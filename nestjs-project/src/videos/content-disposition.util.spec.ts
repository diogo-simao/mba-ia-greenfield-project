import { buildAttachmentDisposition } from './content-disposition.util';

describe('buildAttachmentDisposition', () => {
  it('should keep accents in filename* and replace them in the fallback', () => {
    expect(buildAttachmentDisposition('férias.mp4')).toBe(
      `attachment; filename="f_rias.mp4"; filename*=UTF-8''f%C3%A9rias.mp4`,
    );
  });

  it('should not let the name break the header', () => {
    const header = buildAttachmentDisposition('a"; b\r\nX-Evil: 1.mp4');

    expect(header).not.toMatch(/[\r\n]/);
    expect(header).toContain('filename="a_; b__X-Evil: 1.mp4"');
  });

  it('should encode the characters that encodeURIComponent leaves out', () => {
    expect(buildAttachmentDisposition("it's (1).mp4")).toContain(
      "filename*=UTF-8''it%27s%20%281%29.mp4",
    );
  });
});
