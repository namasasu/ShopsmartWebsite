const KILO_BASE_URL = "https://ai-gateway.kilo.ai/api/v1";

export interface KiloMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
}

export interface KiloTool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface KiloResponse {
  choices: Array<{
    message: {
      role: string;
      content: string | null;
      tool_calls?: Array<{
        id: string;
        type: "function";
        function: { name: string; arguments: string };
      }>;
    };
    finish_reason: string;
  }>;
}

export function isKiloConfigured(): boolean {
  return Boolean(process.env.KILO_API_KEY?.trim());
}

export async function kiloChat(
  messages: KiloMessage[],
  tools?: KiloTool[],
  model?: string
): Promise<KiloResponse> {
  const apiKey = process.env.KILO_API_KEY?.trim();
  if (!apiKey) throw new Error("KILO_API_KEY is not configured");

  const selectedModel = model || process.env.KILO_MODEL || "anthropic/claude-sonnet-4.5";

  const body: Record<string, unknown> = {
    model: selectedModel,
    messages,
    temperature: 0.7,
    max_tokens: 1024,
  };
  if (tools && tools.length > 0) {
    body.tools = tools;
    body.tool_choice = "auto";
  }

  const response = await fetch(`${KILO_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Kilo Gateway error ${response.status}: ${text}`);
  }

  return response.json() as Promise<KiloResponse>;
}