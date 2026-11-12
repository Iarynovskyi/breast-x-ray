import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';

import { ApiError, type UploadFields, uploadFiles } from '../../api/client';
import type { PatientConflict } from '../../api/types';

/**
 * Рядок «Щойно завантажені» в цьому вікні. Ім'я файлу живе лише тут (у пам'яті браузера): на сервер воно не
 * зберігається, бо часто містить прізвище пацієнта. Після відповіді сервера рядок прив'язується до uploadId,
 * а стан («Аналіз…», «Готово»…) береться зі списку /api/uploads.
 */
export interface LocalRow {
  key: string;
  name: string;
  size: number;
  uploadId: string | null;
  /** sending — ще надсилається; error — не прийнято (текст українською); cancelled — скасовано при конфлікті. */
  state: 'sending' | 'sent' | 'error' | 'cancelled';
  error: string | null;
}

interface Pending {
  files: Blob[];
  names: string[];
  keys: string[];
  fields: UploadFields;
  conflict: PatientConflict;
}

let seq = 0;

export function useUploader(maxMb: number | undefined) {
  const qc = useQueryClient();
  const [rows, setRows] = useState<LocalRow[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const patch = (keys: string[], f: (r: LocalRow, i: number) => Partial<LocalRow>) =>
    setRows((all) =>
      all.map((r) => {
        const i = keys.indexOf(r.key);
        return i < 0 ? r : { ...r, ...f(r, i) };
      }),
    );

  const send = useCallback(
    async (files: Blob[], names: string[], keys: string[], fields: UploadFields) => {
      setBusy(true);
      try {
        const res = await uploadFiles(files, names, fields);
        patch(keys, (_, i) => {
          const it = res.items.find((x) => x.index === i);
          return it?.ok
            ? { state: 'sent', uploadId: it.upload!.id, error: null }
            : { state: 'error', error: it?.error ?? 'Файл не прийнято' };
        });
        await qc.invalidateQueries({ queryKey: ['uploads'] });
      } catch (e) {
        const body = e instanceof ApiError ? (e.body as Partial<PatientConflict> | undefined) : undefined;
        if (e instanceof ApiError && e.status === 409 && body?.code === 'PATIENT_CONFLICT') {
          setPending({ files, names, keys, fields, conflict: body as PatientConflict });
          return;
        }
        const msg = e instanceof ApiError ? e.message : 'Сервер недоступний. Спробуйте ще раз.';
        patch(keys, () => ({ state: 'error', error: msg }));
      } finally {
        setBusy(false);
      }
    },
    [qc],
  );

  /** Додати файли й надіслати. Завеликі відсіюються ще в браузері. */
  const submit = useCallback(
    (list: { blob: Blob; name: string }[], fields: UploadFields) => {
      const limit = (maxMb ?? 20) * 1024 * 1024;
      const fresh: LocalRow[] = list.map((f) => ({
        key: `u${++seq}`,
        name: f.name,
        size: f.blob.size,
        uploadId: null,
        state: f.blob.size > limit ? 'error' : 'sending',
        error:
          f.blob.size > limit
            ? `Файл більший за ${maxMb ?? 20} МБ. Зменште розмір або стисніть знімок.`
            : null,
      }));
      setRows((all) => [...fresh, ...all]);
      const ok = list
        .map((f, i) => ({ ...f, key: fresh[i].key }))
        .filter((_, i) => fresh[i].state === 'sending');
      if (!ok.length) return Promise.resolve();
      return send(
        ok.map((f) => f.blob),
        ok.map((f) => f.name),
        ok.map((f) => f.key),
        fields,
      );
    },
    [maxMb, send],
  );

  /** Відповідь на конфлікт пацієнта: file — пацієнт з DICOM, selected — вибраний у формі, null — скасувати. */
  const resolve = useCallback(
    async (choice: 'file' | 'selected' | null) => {
      const p = pending;
      setPending(null);
      if (!p) return;
      if (!choice) {
        patch(p.keys, () => ({ state: 'cancelled', error: 'Скасовано: пацієнт у файлі інший' }));
        return;
      }
      await send(p.files, p.names, p.keys, { ...p.fields, patientChoice: choice });
    },
    [pending, send],
  );

  return { rows, submit, busy, pending, resolve };
}
