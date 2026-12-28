import { InventoryStore, type StoredOrder, type Product, type SupportMessageRecord, type AiAgentConfig, type AiConversationState } from "./inventory-store.ts";
import { createHash } from "node:crypto";
import { isKiloConfigured, kiloChat, type KiloMessage, type KiloTool } from "./kilo-gateway.ts";

interface AiToolResult {
  success: boolean;
  data?: unknown;
  error?: string;
}

interface OrderLookupResult {
  order: StoredOrder | null;
  message: string;
}

interface ProductSearchResult {
  products: Product[];
  message: string;
}

const FAQ_PATTERNS: Array<{ pattern: RegExp; response: string; tools: string[] }> = [
  {
    pattern: /\b(where|track|status)\b.*\b(order|parcel|delivery)\b/i,
    response: "I can check your order status. Please provide your order ID (format: SSXXXXXX-XXXXX).",
    tools: ["lookup_order"]
  },
  {
    pattern: /\b(return|refund|exchange)\b/i,
    response: "Our return policy: 30 days from delivery for unused items in original packaging. Refunds process within 5-10 business days. Would you like me to check your order for return eligibility?",
    tools: []
  },
  {
    pattern: /\b(delivery|shipping|ship|collect)\b/i,
    response: "We offer standard delivery (R59.99, free over R500) and click & collect from participating stores. Delivery takes 2-5 business days. What's your order ID?",
    tools: ["lookup_order"]
  },
  {
    pattern: /\b(payment|pay|payfast|card)\b/i,
    response: "We accept PayFast (card, EFT, instant EFT). Orders are confirmed once payment clears. Need help with a specific payment?",
    tools: ["lookup_order"]
  },
  {
    pattern: /\b(product|item|stock|available|price)\b/i,
    response: "I can search our product catalogue. What are you looking for?",
    tools: ["search_products"]
  },
  {
    pattern: /\b(account|profile|password|email|sign.?in|login)\b/i,
    response: "For account help, please sign in to your customer account or let me know what you need — password reset, email update, order history, etc.",
    tools: []
  },
  {
    pattern: /\b(human|agent|person|speak|talk)\b/i,
    response: "I'll transfer you to a human agent. One moment please.",
    tools: ["escalate"]
  },
  {
    pattern: /\b(hello|hi|hey|help)\b/i,
    response: "Hello! I'm ShopSmart's AI assistant. I can help with orders, products, delivery, returns, and more. What do you need?",
    tools: []
  }
];

export class AiSupportAgent {
  private inventoryStore: InventoryStore;
  private products: Product[];
  private orders: StoredOrder[];

  constructor(inventoryStore: InventoryStore, products: Product[], orders: StoredOrder[]) {
    this.inventoryStore = inventoryStore;
    this.products = products;
    this.orders = orders;
  }

  async processMessage(conversationId: string, customerMessage: string, customerName: string): Promise<SupportMessageRecord | null> {
    const config = this.inventoryStore.getAiAgentConfig();
    if (!config.enabled) return null;

    const state = this.inventoryStore.getAiConversationState(conversationId);
    if (state.status !== "active") return null;

    const recentMessages = this.inventoryStore.listSupportMessages(conversationId).slice(-10);
    const context = this.buildContext(recentMessages, customerName);

    const response = await this.generateResponse(customerMessage, context, config, conversationId);
    if (!response) return null;

    const aiMessage: SupportMessageRecord = {
      message_id: createHash("sha256").update(`${conversationId}-${Date.now()}-${Math.random()}`).digest("hex").slice(0, 32),
      conversation_id: conversationId,
      sender_type: "ai",
      sender_id: null,
      sender_name: "ShopSmart Assistant",
      body: response.text,
      created_at: new Date().toISOString()
    };

    this.inventoryStore.addSupportMessage(aiMessage);
    this.inventoryStore.updateAiConversationState(conversationId, {
      last_ai_response_at: aiMessage.created_at,
      context_summary: response.contextSummary
    });

    if (response.escalate) {
      this.inventoryStore.updateAiConversationState(conversationId, { status: "escalated" });
      this.inventoryStore.updateSupportConversation(conversationId, { status: "open" });
    }

    return aiMessage;
  }

  private buildContext(messages: SupportMessageRecord[], customerName: string): string {
    if (messages.length === 0) return `Customer: ${customerName}\nNo previous messages.`;
    return `Customer: ${customerName}\nRecent conversation:\n` +
      messages.map(m => `${m.sender_type === "customer" ? "Customer" : m.sender_type === "ai" ? "AI" : "Agent"}: ${m.body}`).join("\n");
  }

  private async generateResponse(
    message: string,
    context: string,
    config: AiAgentConfig,
    conversationId: string
  ): Promise<{ text: string; contextSummary: string; escalate: boolean } | null> {
    if (isKiloConfigured()) {
      try {
        return await this.generateLlmResponse(message, context, conversationId);
      } catch (error) {
        console.error("Kilo Gateway error, falling back to rule-based:", error);
      }
    }
    return this.generateRuleBasedResponse(message, context, conversationId);
  }

  private async generateLlmResponse(
    message: string,
    context: string,
    conversationId: string
  ): Promise<{ text: string; contextSummary: string; escalate: boolean } | null> {
    const tools: KiloTool[] = [
      {
        type: "function",
        function: {
          name: "lookup_order",
          description: "Look up an order by its order ID (format: SSXXXXXX-XXXXX)",
          parameters: {
            type: "object",
            properties: {
              order_id: { type: "string", description: "The order ID to look up" }
            },
            required: ["order_id"]
          }
        }
      },
      {
        type: "function",
        function: {
          name: "search_products",
          description: "Search the product catalogue by keyword",
          parameters: {
            type: "object",
            properties: {
              query: { type: "string", description: "Search query" }
            },
            required: ["query"]
          }
        }
      },
      {
        type: "function",
        function: {
          name: "escalate_to_human",
          description: "Escalate the conversation to a human agent",
          parameters: {
            type: "object",
            properties: {
              reason: { type: "string", description: "Reason for escalation" }
            },
            required: ["reason"]
          }
        }
      }
    ];

    const systemPrompt = `You are ShopSmart's AI customer support assistant. You help customers with orders, products, delivery, returns, and account questions. Be helpful, concise, and friendly. Use the available tools when needed. If you cannot help, offer to escalate to a human agent.

ShopSmart offers:
- Standard delivery: R59.99, free over R500
- Click & collect from participating stores
- PayFast payments (card, EFT, instant EFT)
- 30-day returns for unused items in original packaging
- Refunds within 5-10 business days

Current customer context:
${context}`;

    const messages: KiloMessage[] = [
      { role: "system", content: systemPrompt },
      { role: "user", content: message }
    ];

    let escalate = false;
    const toolResults: string[] = [];

    // First call - may include tool calls
    const response = await kiloChat(messages, tools);
    const choice = response.choices[0];
    if (!choice) return null;

    if (choice.message.tool_calls && choice.message.tool_calls.length > 0) {
      messages.push(choice.message as KiloMessage);

      for (const toolCall of choice.message.tool_calls) {
        const args = JSON.parse(toolCall.function.arguments);
        let result: string;

        if (toolCall.function.name === "lookup_order") {
          const lookup = await this.lookupOrder(args.order_id);
          result = lookup.message;
        } else if (toolCall.function.name === "search_products") {
          const search = await this.searchProducts(args.query);
          result = search.message;
        } else if (toolCall.function.name === "escalate_to_human") {
          escalate = true;
          result = "Escalating to human agent.";
        } else {
          result = "Unknown tool.";
        }

        toolResults.push(result);
        messages.push({
          role: "tool",
          content: result,
          tool_call_id: toolCall.id
        });
      }

      // Second call with tool results
      const finalResponse = await kiloChat(messages, tools);
      const finalChoice = finalResponse.choices[0];
      if (!finalChoice) return null;

      return {
        text: finalChoice.message.content || "I couldn't generate a response.",
        contextSummary: toolResults.join("; ") || "LLM response",
        escalate
      };
    }

    return {
      text: choice.message.content || "I'm not sure how to help with that.",
      contextSummary: "LLM response",
      escalate: false
    };
  }

  private async generateRuleBasedResponse(
    message: string,
    context: string,
    conversationId: string
  ): Promise<{ text: string; contextSummary: string; escalate: boolean } | null> {
    const matched = this.matchFaq(message);
    if (matched) {
      if (matched.tools.includes("lookup_order")) {
        const orderId = this.extractOrderId(message);
        if (orderId) {
          const result = await this.lookupOrder(orderId);
          return {
            text: `${matched.response}\n\n${result.message}`,
            contextSummary: `Order lookup: ${orderId}`,
            escalate: false
          };
        }
      }
      if (matched.tools.includes("search_products")) {
        const query = this.extractProductQuery(message);
        if (query) {
          const result = await this.searchProducts(query);
          return {
            text: `${matched.response}\n\n${result.message}`,
            contextSummary: `Product search: ${query}`,
            escalate: false
          };
        }
      }
      if (matched.tools.includes("escalate")) {
        return {
          text: matched.response,
          contextSummary: "Customer requested human agent",
          escalate: true
        };
      }
      return {
        text: matched.response,
        contextSummary: "FAQ match",
        escalate: false
      };
    }

    const lower = message.toLowerCase();
    if (lower.includes("order") && this.extractOrderId(message)) {
      const orderId = this.extractOrderId(message)!;
      const result = await this.lookupOrder(orderId);
      return {
        text: result.message,
        contextSummary: `Order lookup: ${orderId}`,
        escalate: false
      };
    }

    return {
      text: "I'm not sure I understand. Could you rephrase or ask about your order, delivery, returns, products, or account? You can also ask to speak with a human agent.",
      contextSummary: "No match - fallback response",
      escalate: false
    };
  }

  private matchFaq(message: string) {
    for (const faq of FAQ_PATTERNS) {
      if (faq.pattern.test(message)) return faq;
    }
    return null;
  }

  private extractOrderId(message: string): string | null {
    const match = message.match(/\b(SS\d{6}-\d{5})\b/i);
    return match ? match[1].toUpperCase() : null;
  }

  private extractProductQuery(message: string): string | null {
    const stopWords = ["what", "do", "you", "have", "for", "the", "a", "an", "in", "on", "at", "is", "are", "can", "i", "get", "find", "show", "me", "products", "items", "stock", "available", "price"];
    const words = message.toLowerCase().split(/\s+/).filter(w => w.length > 2 && !stopWords.includes(w));
    return words.length > 0 ? words.join(" ") : null;
  }

  private async lookupOrder(orderId: string): Promise<OrderLookupResult> {
    const order = this.orders.find(o => o.order_id === orderId);
    if (!order) {
      return { order: null, message: `Order ${orderId} not found. Please check the order ID.` };
    }
    const lines = order.lines.map(l => `  • ${l.quantity}× ${l.sku} @ R${l.unit_price.toFixed(2)}`).join("\n");
    return {
      order,
      message: `Order ${order.order_id} (${order.status}):\n${lines}\nTotal: R${order.total.toFixed(2)}\nDelivery: ${order.delivery_method === "collect" ? "Click & Collect" : "Standard"}\n${order.delivery_due_date ? `Due: ${new Date(order.delivery_due_date).toLocaleDateString("en-ZA")}` : ""}`
    };
  }

  private async searchProducts(query: string): Promise<ProductSearchResult> {
    const terms = query.toLowerCase().split(/\s+/);
    const results = this.products
      .filter(p => p.status === "Active" && terms.some(t =>
        p.name.toLowerCase().includes(t) ||
        p.category.toLowerCase().includes(t) ||
        (p.subcategory?.toLowerCase().includes(t) ?? false) ||
        p.sku.toLowerCase().includes(t)
      ))
      .slice(0, 5);
    if (results.length === 0) {
      return { products: [], message: `No products found for "${query}". Try a different search term.` };
    }
    const lines = results.map(p => `  • ${p.name} (${p.sku}) — R${p.price.toFixed(2)}${p.wasPrice ? ` (was R${p.wasPrice.toFixed(2)})` : ""} [${p.category}]`).join("\n");
    return { products: results, message: `Found ${results.length} product(s):\n${lines}` };
  }
}