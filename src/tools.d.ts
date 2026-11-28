import type { Dealport } from "./index.js";

export interface JsonSchemaProperty {
  type?: string | string[];
  description?: string;
  enum?: unknown[];
  items?: JsonSchemaProperty | Record<string, unknown>;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean | Record<string, unknown>;
}

export interface ToolJsonSchema {
  type: "object";
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface DealportToolSpec {
  readonly name: string;
  readonly paid: boolean;
  readonly averyMutation: boolean;
  readonly readOnlyHint: boolean;
  readonly destructiveHint: boolean;
  readonly openWorldHint: boolean;
  readonly description: string;
  readonly parameters: ToolJsonSchema;
}

export interface ToolSelectionOptions {
  includePaid?: boolean;
  include_paid?: boolean;
  includeAveryMutations?: boolean;
  include_avery_mutations?: boolean;
}

export interface OpenAiToolOptions extends ToolSelectionOptions {
  format?: "chat" | "responses";
  strict?: boolean;
}

export interface OpenAiChatFunctionTool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: ToolJsonSchema;
    strict?: boolean;
  };
}

export interface OpenAiResponsesFunctionTool {
  type: "function";
  name: string;
  description: string;
  parameters: ToolJsonSchema;
  strict?: boolean;
}

export type OpenAiToolDefinition = OpenAiChatFunctionTool | OpenAiResponsesFunctionTool;

export interface AnthropicToolDefinition {
  name: string;
  description: string;
  input_schema: ToolJsonSchema;
}

export interface DealportToolDefinition {
  name: string;
  description: string;
  paid: boolean;
  averyMutation: boolean;
  parameters: ToolJsonSchema;
  inputSchema: ToolJsonSchema;
  execute: (args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

export interface VercelAiToolEntry<TSchema = ToolJsonSchema> {
  description: string;
  parameters: TSchema;
  inputSchema: TSchema;
  execute: (args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

export interface VercelAiToolsOptions<TSchema = ToolJsonSchema, TTool = VercelAiToolEntry<TSchema>>
  extends ToolSelectionOptions {
  jsonSchema?: (schema: ToolJsonSchema) => TSchema;
  tool?: (definition: VercelAiToolEntry<TSchema>) => TTool;
}

export declare const TOOL_SPECS: readonly DealportToolSpec[];

export declare function openaiTools(options: OpenAiToolOptions & { format: "responses" }): OpenAiResponsesFunctionTool[];
export declare function openaiTools(options?: OpenAiToolOptions): OpenAiChatFunctionTool[];

export declare function anthropicTools(options?: ToolSelectionOptions): AnthropicToolDefinition[];

export declare function dispatchToolCall(
  client: Dealport,
  name: string,
  args?: string | Record<string, unknown> | null,
): Promise<Record<string, unknown>>;

export declare function toolDefinitions(
  client?: Dealport | null,
  options?: ToolSelectionOptions,
): Record<string, DealportToolDefinition>;
export declare function toolDefinitions(options: ToolSelectionOptions): Record<string, DealportToolDefinition>;

export declare function vercelAiTools<TSchema = ToolJsonSchema, TTool = VercelAiToolEntry<TSchema>>(
  client?: Dealport | null,
  options?: VercelAiToolsOptions<TSchema, TTool>,
): Record<string, TTool>;
export declare function vercelAiTools<TSchema = ToolJsonSchema, TTool = VercelAiToolEntry<TSchema>>(
  options: VercelAiToolsOptions<TSchema, TTool>,
): Record<string, TTool>;
