export type Choice = { value: string; name: string; description?: string; group?: string };
export type Selector = { id: string; currentValue: string; options: Choice[] };
export type ModelConfig = { model: Selector; effort?: Selector };

export function selected(selector: Selector) {
  return selector.options.find(item => item.value === selector.currentValue)?.name ?? selector.currentValue;
}

export function needsConfirmation(config: ModelConfig, selector: Selector, value: string, conversation: boolean) {
  return conversation && selector.id === config.model.id && selector.currentValue !== value;
}
