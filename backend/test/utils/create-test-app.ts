import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { LLM_ADAPTER, type LlmAdapter } from '../../src/common/llm/llm.types';
import {
  OBJECT_STORE,
  type ObjectStore,
} from '../../src/common/storage/object-store';
import { RedisIoAdapter } from '../../src/modules/realtime/redis-io.adapter';
import {
  MAIL_TRANSPORT,
  type MailTransport,
} from '../../src/modules/mail/mail.service';

/**
 * The real AppModule with the real global configuration (prefix, pipes, CORS, helmet).
 * `mailTransport` replaces the SMTP connection with a fake one that tests can inspect; without it
 * the test environment has no email settings, so nothing is sent. `objectStore` does the same for the
 * file storage (without it uploads answer 503).
 */
export async function createTestApp(
  options: {
    mailTransport?: MailTransport;
    objectStore?: ObjectStore;
    /** A fake model; without it AI features are off. */
    llmAdapter?: LlmAdapter;
    /** Connects live updates through Redis, as several API instances do in production. */
    redisUrl?: string;
  } = {},
): Promise<INestApplication> {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  if (options.mailTransport) {
    builder.overrideProvider(MAIL_TRANSPORT).useValue(options.mailTransport);
  }
  if (options.objectStore) {
    builder.overrideProvider(OBJECT_STORE).useValue(options.objectStore);
  }
  if (options.llmAdapter) {
    builder.overrideProvider(LLM_ADAPTER).useValue(options.llmAdapter);
  }
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  if (options.redisUrl) {
    const adapter = new RedisIoAdapter(app, options.redisUrl);
    adapter.connect();
    app.useWebSocketAdapter(adapter);
  }
  await app.init();
  return app;
}
