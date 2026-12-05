import { net } from 'electron';
import type {
  LlmChatTurn,
  LlmListModelsResult,
  LlmTestResult,
} from '../shared/types.js';
import {
  listOpenAiModels,
  streamOpenAiChatCompletion,
  testOpenAiConnection,
  type FetchLike,
} from './llmCore.js';

const electronFetch: FetchLike = (url, init) => net.fetch(url, init);

interface ActiveStreamEntry {
  controller: AbortController;
  abortedByUser: boolean;
}

export class LlmClientManager {
  private readonly activeStreams = new Map<string, ActiveStreamEntry>();

  public async testProfile(params: {
    baseUrl: string;
    apiKey: string;
    model: string;
  }): Promise<LlmTestResult> {
    return testOpenAiConnection({
      fetchImpl: electronFetch,
      baseUrl: params.baseUrl,
      apiKey: params.apiKey,
      model: params.model,
    });
  }

  public async fetchModels(params: {
    baseUrl: string;
    apiKey: string;
  }): Promise<LlmListModelsResult> {
    return listOpenAiModels({
      fetchImpl: electronFetch,
      baseUrl: params.baseUrl,
      apiKey: params.apiKey,
    });
  }

  public async runStream(params: {
    requestId: string;
    baseUrl: string;
    apiKey: string;
    model: string;
    temperature?: number;
    messages: LlmChatTurn[];
    onDelta: (delta: { contentDelta?: string; reasoningDelta?: string }) => void;
  }): Promise<{ aborted: boolean; content: string; reasoning: string; model: string }> {
    this.cancelStream(params.requestId);
    const entry: ActiveStreamEntry = {
      controller: new AbortController(),
      abortedByUser: false,
    };
    this.activeStreams.set(params.requestId, entry);

    try {
      const res = await streamOpenAiChatCompletion({
        fetchImpl: electronFetch,
        baseUrl: params.baseUrl,
        apiKey: params.apiKey,
        model: params.model,
        temperature: params.temperature,
        messages: params.messages,
        signal: entry.controller.signal,
        onDelta: params.onDelta,
      });
      return {
        aborted: entry.abortedByUser,
        ...res,
      };
    } catch (err) {
      if (entry.abortedByUser) {
        return {
          aborted: true,
          content: '',
          reasoning: '',
          model: params.model,
        };
      }
      throw err;
    } finally {
      if (this.activeStreams.get(params.requestId) === entry) {
        this.activeStreams.delete(params.requestId);
      }
    }
  }

  public cancelStream(requestId: string): void {
    const entry = this.activeStreams.get(requestId);
    if (!entry) return;
    entry.abortedByUser = true;
    this.activeStreams.delete(requestId);
    entry.controller.abort(new Error('USER_ABORTED'));
  }

  public cancelAllStreams(): void {
    for (const [id, entry] of this.activeStreams) {
      entry.abortedByUser = true;
      this.activeStreams.delete(id);
      entry.controller.abort(new Error('APP_QUIT'));
    }
  }
}
