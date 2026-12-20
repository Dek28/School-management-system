// Provider abstraction for the school assistant. Each provider turns the same neutral conversation
// into its own request and reads back text and requested tool calls. No library: plain `fetch`.
//
// Neutral turns:
//   { role: 'user', text }
//   { role: 'assistant', text?, calls?: [{ id, name, args }] }
//   { role: 'tool', id, name, content }   (content is a JSON string made by our own functions)

export class ProviderError extends Error {}

const asObject = (text) => {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
};

/** Sends one request. Provider error bodies are never passed on: they can echo the prompt. */
async function post(fetchImpl, url, headers, body, timeoutMs) {
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new ProviderError('The AI service could not be reached');
  }
  if (!res.ok) throw new ProviderError(`The AI service refused the request (${res.status})`);
  try {
    return await res.json();
  } catch {
    throw new ProviderError('The AI service sent an unreadable answer');
  }
}

const dropExtras = (schema) => {
  if (Array.isArray(schema)) return schema.map(dropExtras);
  if (!schema || typeof schema !== 'object') return schema;
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([k]) => k !== 'additionalProperties')
      .map(([k, v]) => [k, dropExtras(v)]),
  );
};

function openai({ apiKey, model, baseUrl, timeoutMs, maxTokens, fetchImpl }) {
  return {
    label: 'openai',
    model,
    async complete({ system, turns, tools }) {
      const messages = [{ role: 'system', content: system }];
      for (const t of turns) {
        if (t.role === 'user') messages.push({ role: 'user', content: t.text });
        else if (t.role === 'tool') {
          messages.push({ role: 'tool', tool_call_id: t.id, content: t.content });
        } else {
          messages.push({
            role: 'assistant',
            content: t.text ?? null,
            ...(t.calls?.length && {
              tool_calls: t.calls.map((c) => ({
                id: c.id,
                type: 'function',
                function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) },
              })),
            }),
          });
        }
      }
      const data = await post(
        fetchImpl,
        `${baseUrl ?? 'https://api.openai.com/v1'}/chat/completions`,
        { Authorization: `Bearer ${apiKey}` },
        {
          model,
          messages,
          max_completion_tokens: maxTokens,
          ...(tools.length && {
            tools: tools.map((t) => ({
              type: 'function',
              function: { name: t.name, description: t.description, parameters: t.parameters },
            })),
          }),
        },
        timeoutMs,
      );
      const message = data?.choices?.[0]?.message;
      if (!message) throw new ProviderError('The AI service sent an empty answer');
      return {
        text: typeof message.content === 'string' ? message.content : '',
        calls: (message.tool_calls ?? []).map((c) => ({
          id: String(c.id),
          name: String(c.function?.name ?? ''),
          args: asObject(c.function?.arguments ?? '{}'),
        })),
      };
    },
  };
}

function gemini({ apiKey, model, baseUrl, timeoutMs, maxTokens, fetchImpl }) {
  return {
    label: 'gemini',
    model,
    async complete({ system, turns, tools }) {
      const contents = [];
      for (const t of turns) {
        if (t.role === 'user') contents.push({ role: 'user', parts: [{ text: t.text }] });
        else if (t.role === 'assistant') {
          const parts = [
            ...(t.text ? [{ text: t.text }] : []),
            ...(t.calls ?? []).map((c) => ({ functionCall: { name: c.name, args: c.args ?? {} } })),
          ];
          contents.push({ role: 'model', parts });
        } else {
          const part = {
            functionResponse: { name: t.name, response: { content: asObject(t.content) ?? {} } },
          };
          const last = contents.at(-1);
          // Results of one round travel together in a single turn.
          if (last?.role === 'user' && last.parts.every((p) => p.functionResponse)) {
            last.parts.push(part);
          } else contents.push({ role: 'user', parts: [part] });
        }
      }
      const data = await post(
        fetchImpl,
        `${baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta'}/models/${encodeURIComponent(model)}:generateContent`,
        { 'x-goog-api-key': apiKey },
        {
          systemInstruction: { parts: [{ text: system }] },
          contents,
          generationConfig: { maxOutputTokens: maxTokens },
          ...(tools.length && {
            tools: [
              {
                functionDeclarations: tools.map((t) => ({
                  name: t.name,
                  description: t.description,
                  parameters: dropExtras(t.parameters),
                })),
              },
            ],
          }),
        },
        timeoutMs,
      );
      const parts = data?.candidates?.[0]?.content?.parts;
      if (!Array.isArray(parts)) throw new ProviderError('The AI service sent an empty answer');
      const calls = parts
        .filter((p) => p.functionCall)
        .map((p, i) => ({
          id: `call_${i}`,
          name: String(p.functionCall.name ?? ''),
          args:
            p.functionCall.args && typeof p.functionCall.args === 'object'
              ? p.functionCall.args
              : {},
        }));
      return { text: parts.map((p) => (typeof p.text === 'string' ? p.text : '')).join(''), calls };
    },
  };
}

/** The configured provider, or null when none is set up. */
export function createProvider(env, fetchImpl = globalThis.fetch) {
  if (env.AI_PROVIDER === 'none' || !env.AI_API_KEY || !env.AI_MODEL) return null;
  const settings = {
    apiKey: env.AI_API_KEY,
    model: env.AI_MODEL,
    baseUrl: env.AI_BASE_URL?.replace(/\/+$/, ''),
    timeoutMs: env.AI_TIMEOUT_MS,
    maxTokens: env.AI_MAX_OUTPUT_TOKENS,
    fetchImpl,
  };
  return env.AI_PROVIDER === 'openai' ? openai(settings) : gemini(settings);
}
