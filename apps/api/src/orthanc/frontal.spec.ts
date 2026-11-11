import { pickSeries } from './frontal';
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
