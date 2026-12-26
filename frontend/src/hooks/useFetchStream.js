import { useRef, useCallback } from 'react';

export const useFetchStream = () => {
  const abortRef = useRef(null);

  const stream = useCallback(async (url, options, onChunk, onError) => {
    // Abort any ongoing request
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || `HTTP ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop(); // keep incomplete chunk for next iteration

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const dataStr = line.slice(6).trim();
            if (dataStr === '[DONE]') continue;
            let data;
            try {
              data = JSON.parse(dataStr);
            } catch {
              console.debug('Incomplete SSE chunk, skipping...');
              continue;
            }
            // Check data.error OUTSIDE JSON.parse try/catch so server errors aren't swallowed
            if (data.error) throw new Error(data.error);
            if (data.text) onChunk(data.text);
          }
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        onError(err);
      }
    }
  }, []);

  const abort = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  return { stream, abort };
};
