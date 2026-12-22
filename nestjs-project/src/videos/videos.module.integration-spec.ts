import { Test } from '@nestjs/testing';
import { videoTestImports } from '../test/video-fixtures';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';

describe('VideosModule', () => {
  it('should compile and resolve VideosService', async () => {
    const module = await Test.createTestingModule({
      imports: [...videoTestImports(), VideosModule],
    }).compile();

    expect(module.get(VideosService)).toBeInstanceOf(VideosService);
    await module.close();
  }, 30000);
});
