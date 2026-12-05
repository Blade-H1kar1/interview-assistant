import type { AsrConnectionTestResult, AsrProviderType, AudioChannel } from '@shared/domain'
import type {
  AsrProviderPort,
  AsrResolvedConfig,
  AsrStreamCallbacks,
  AsrStreamSession
} from '../core/ports'
import { DashscopeAsrAdapter } from './dashscope-asr-adapter'
import { TencentAsrAdapter } from './tencent-asr-adapter'

export class RealtimeAsrProvider implements AsrProviderPort {
  private readonly adapters: Record<AsrProviderType, AsrProviderPort> = {
    tencent: new TencentAsrAdapter(),
    dashscope: new DashscopeAsrAdapter()
  }

  openStream(
    config: AsrResolvedConfig,
    channel: AudioChannel,
    callbacks: AsrStreamCallbacks
  ): Promise<AsrStreamSession> {
    return this.adapters[config.provider].openStream(config, channel, callbacks)
  }

  testConnection(config: AsrResolvedConfig): Promise<AsrConnectionTestResult> {
    return this.adapters[config.provider].testConnection(config)
  }
}
