import { generateSlug } from './slug.util';
import { SLUG_LENGTH } from './videos.constants';

describe('generateSlug', () => {
  it('should have 11 characters that are safe in a URL', () => {
    for (let i = 0; i < 100; i++) {
      const slug = generateSlug();
      expect(slug).toHaveLength(SLUG_LENGTH);
      expect(slug).toMatch(/^[A-Za-z0-9_-]+$/);
    }
  });

  it('should not repeat in a large sample', () => {
    const slugs = new Set(Array.from({ length: 10_000 }, generateSlug));
    expect(slugs.size).toBe(10_000);
  });
});
