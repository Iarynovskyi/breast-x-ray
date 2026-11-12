import { imageInstanceCount, isMediScanSeries, pickSeries, viewRank } from './frontal';
import type { OrthancSeries } from './orthanc.client';

function s(id: string, modality: string, view?: string, instances = ['i']): OrthancSeries {
  return { ID: id, MainDicomTags: { Modality: modality, ViewPosition: view }, Instances: instances };
}

describe('pickSeries', () => {
  it('PA важливіша за AP, бічну й невідому', () => {
    expect(pickSeries([s('lat', 'DX', 'LL'), s('ap', 'DX', 'AP'), s('pa', 'CR', 'PA')])?.ID).toBe('pa');
    expect(pickSeries([s('lat', 'DX', 'LL'), s('unk', 'DX'), s('ap', 'DX', 'AP')])?.ID).toBe('ap');
    expect(pickSeries([s('lat', 'DX', 'LATERAL'), s('unk', 'DX', '')])?.ID).toBe('unk');
  });

  it('лише бічна — все одно аналізуємо (guard моделі позначить not_frontal)', () => {
    expect(pickSeries([s('lat', 'DX', 'LL')])?.ID).toBe('lat');
  });

  it('пропускає не-рентген і порожні серії; немає рентгену — null', () => {
    expect(pickSeries([s('sr', 'SR'), s('empty', 'DX', 'PA', []), s('ok', 'dx', 'ap')])?.ID).toBe('ok');
    expect(pickSeries([s('ct', 'CT'), s('sr', 'SR')])).toBeNull();
  });

  it('за рівності — порядок Orthanc', () => {
    expect(pickSeries([s('a', 'DX', 'PA'), s('b', 'DX', 'PA')])?.ID).toBe('a');
  });
});

describe('серії MediScan (результати для PACS)', () => {
  const ms = (id: string, modality: string, uid = `uid-${id}`): OrthancSeries => ({
    ID: id,
    MainDicomTags: {
      Modality: modality,
      Manufacturer: 'MediScan',
      SeriesDescription: 'MediScan AI',
      SeriesInstanceUID: uid,
    },
    Instances: ['x'],
  });

  it('не обираються для аналізу навіть з Modality DX', () => {
    expect(pickSeries([ms('sc', 'DX'), s('lat', 'DX', 'LL')])?.ID).toBe('lat');
    expect(pickSeries([ms('sc', 'OT'), ms('sr', 'SR')])).toBeNull();
  });

  it('розпізнаються за тегами або за UID з pacs_exports; не рахуються як нові знімки', () => {
    expect(isMediScanSeries(ms('a', 'OT'))).toBe(true);
    const renamed: OrthancSeries = {
      ID: 'b',
      MainDicomTags: { Modality: 'OT', SeriesInstanceUID: 'u-b' },
      Instances: ['i'],
    };
    expect(isMediScanSeries(renamed)).toBe(false);
    expect(isMediScanSeries(renamed, new Set(['u-b']))).toBe(true);
    // чужа серія з тим самим описом, але іншим виробником — звичайна
    expect(
      isMediScanSeries({
        ...renamed,
        MainDicomTags: { SeriesDescription: 'MediScan AI', Manufacturer: 'X' },
      }),
    ).toBe(false);
    expect(
      imageInstanceCount([ms('a', 'OT'), s('pa', 'DX', 'PA', ['1', '2']), renamed], new Set(['u-b'])),
    ).toBe(2);
  });

  it('ранг проєкції', () => {
    expect([viewRank('PA'), viewRank('ap'), viewRank(null), viewRank('LL')]).toEqual([0, 1, 2, 3]);
  });
});
