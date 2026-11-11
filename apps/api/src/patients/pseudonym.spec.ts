import { patientIdHash } from './pseudonym';

const SECRET = 'test-secret-0123456789';

describe('patientIdHash', () => {
  it('детермінований для того самого PatientID і секрету', () => {
    expect(patientIdHash(SECRET, 'SIM-00001', '1.2.3')).toBe(patientIdHash(SECRET, 'SIM-00001', '9.9.9'));
  });

  it('не залежить від пробілів навколо PatientID', () => {
    expect(patientIdHash(SECRET, '  SIM-00001 ', '1')).toBe(patientIdHash(SECRET, 'SIM-00001', '2'));
  });

  it('різні пацієнти — різні хеші', () => {
    expect(patientIdHash(SECRET, 'SIM-00001', '1')).not.toBe(patientIdHash(SECRET, 'SIM-00002', '1'));
  });

  it('інший секрет — інший хеш', () => {
    expect(patientIdHash(SECRET, 'SIM-00001', '1')).not.toBe(patientIdHash(`${SECRET}x`, 'SIM-00001', '1'));
  });

  it('64 hex-символи, без PatientID усередині', () => {
    const h = patientIdHash(SECRET, '123456', '1');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain('123456');
  });

  it('порожній PatientID — окремий псевдонім на кожне дослідження', () => {
    expect(patientIdHash(SECRET, '', '1.2.3')).not.toBe(patientIdHash(SECRET, '', '1.2.4'));
    expect(patientIdHash(SECRET, null, '1.2.3')).toBe(patientIdHash(SECRET, '  ', '1.2.3'));
  });

  it('PatientID, що збігається з UID, не плутається з дослідженням без пацієнта', () => {
    expect(patientIdHash(SECRET, '1.2.3', 'x')).not.toBe(patientIdHash(SECRET, '', '1.2.3'));
  });
});
