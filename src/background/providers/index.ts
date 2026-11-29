import type { ProviderId } from '../../shared/settings';
import { streamAnthropic } from './anthropic';
import { streamCompat } from './compat';
import { streamOpenAI } from './openai';
import { TranslateError, type StreamRequest, type StreamResult } from './types';

export function streamCompletion(provider: ProviderId, req: StreamRequest & { baseURL?: string }): Promise<StreamResult> {
  if (provider === 'anthropic') return streamAnthropic(req);
  if (provider === 'openai') return streamOpenAI(req);
  if (!req.baseURL) return Promise.reject(new TranslateError('bad_request', 'No base URL configured for the custom endpoint.'));
  return streamCompat({ ...req, baseURL: req.baseURL });
}

export { TranslateError, AbortedError } from './types';
