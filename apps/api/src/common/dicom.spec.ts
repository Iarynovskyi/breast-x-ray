import { dicomLocalDateTime, newOpaqueId, newUid, OPAQUE_PID_RE, sniffKind } from './dicom';

describe('DICOM-утиліти', () => {
  it('UID: корінь 2.25, лише цифри й крапки, до 64 символів, унікальні', () => {
    const a = newUid();
    expect(a).toMatch(/^2\.25\.\d+$/);
    expect(a.length).toBeLessThanOrEqual(64);
    expect(newUid()).not.toBe(a);
  });

  it('непрозорий PatientID', () => {
    expect(`MEDISCAN-${newOpaqueId()}`).toMatch(OPAQUE_PID_RE);
  });

  it('дата й час у поясі лікарні (Київ: +0200 узимку, +0300 улітку)', () => {
    expect(dicomLocalDateTime(new Date('2026-11-12T08:15:30Z'), 'Europe/Kyiv')).toEqual({
      date: '20261112',
      time: '101530',
      offset: '+0200',
    });
    expect(dicomLocalDateTime(new Date('2026-07-01T22:30:00Z'), 'Europe/Kyiv')).toEqual({
      date: '20260702',
      time: '013000',
      offset: '+0300',
    });
    expect(dicomLocalDateTime(new Date('2026-11-12T08:15:30Z'), 'America/St_Johns').offset).toBe('-0330');
  });

  it('тип файлу — за вмістом', () => {
    const dicom = Buffer.concat([Buffer.alloc(128), Buffer.from('DICM'), Buffer.from('rest')]);
    expect(sniffKind(dicom)).toBe('dicom');
    expect(sniffKind(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('png');
    expect(sniffKind(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(sniffKind(Buffer.from('GIF89a'))).toBeNull();
    expect(sniffKind(Buffer.from('%PDF-1.7 ... .jpg'))).toBeNull();
    expect(sniffKind(Buffer.alloc(0))).toBeNull();
  });
});
