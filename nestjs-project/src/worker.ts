import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module';

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  // On SIGTERM, BullMQ waits for the current job before closing.
  app.enableShutdownHooks();
}
void bootstrap();
