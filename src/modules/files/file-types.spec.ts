import { cleanName, sniff } from './file-types';

describe('files', () => {
  const pad = (s: string) => Buffer.concat([Buffer.from(s, 'latin1'), Buffer.alloc(32)]);
  it.each([['\xff\xd8\xff\xe0', 'image/jpeg'], ['%PDF-1.4', 'application/pdf'], ['\0\0\0\x18ftypqt  ', 'video/quicktime'], ['\0\0\0\x18ftypisom', 'video/mp4'], ['\0\0\0\x18ftypheic', 'image/heic'],
    ['<svg xmlns="x">', null], ['<html><script>', null], ['MZ\x90', null]])('%j is %s', (s, type) => expect(sniff(pad(s))).toBe(type));
  it('makes names safe and uses the real type', () => {
    expect(cleanName('../../etc/passwd.exe', 'png')).toBe('passwd.png');
    expect(cleanName('a"b\r\nc<d>.jpg', 'jpg')).toBe('a_b__c_d_.jpg');
  });
});
