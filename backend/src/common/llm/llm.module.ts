import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { LlmService } from './llm.service';
import { LLM_ADAPTER } from './llm.types';
import { createLlmAdapter } from './providers';

@Global()
@Module({
  providers: [
    {
      provide: LLM_ADAPTER,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => createLlmAdapter(config.llm),
    },
    LlmService,
  ],
  exports: [LlmService],
})
export class LlmModule {}
