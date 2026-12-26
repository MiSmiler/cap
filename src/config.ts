export type Choice = { value: string; name: string; description?: string; group?: string };
export type Selector = { id: string; currentValue: string; options: Choice[] };
export type ModelDefault = { model: string; effort?: string | null };
export type ModelConfig = { model: Selector; effort?: Selector };

export type AcpOption = {
  id: string; category?: string; type: string; currentValue: string;
  options: (Choice | { name: string; options: Choice[] })[];
};

export function readConfig(options: AcpOption[]): ModelConfig | undefined {
  function select(category: string): Selector | undefined {
    const option = options.find(item => item.type === 'select' && item.category === category);
    if (!option) return;
    const choices = option.options.flatMap(item => 'options' in item
      ? item.options.map(choice => ({ ...choice, group: item.name })) : [item]);
    return { id: option.id, currentValue: option.currentValue, options: choices };
  }
  const model = select('model');
  return model && { model, effort: select('thought_level') };
}

export function selected(selector: Selector) {
  return selector.options.find(item => item.value === selector.currentValue)?.name ?? selector.currentValue;
}

export function preference(config: ModelConfig): ModelDefault {
  return { model: config.model.currentValue, effort: config.effort?.currentValue };
}

export async function applyPreference(initial: ModelConfig, desired: ModelDefault,
  change: (id: string, value: string) => Promise<ModelConfig>) {
  let config = initial;
  for (const key of ['model', 'effort'] as const) {
    const value = desired[key];
    const field = config[key];
    if (value == null || value === field?.currentValue) continue;
    if (!field?.options.some(item => item.value === value)) throw new Error('Saved option unavailable.');
    config = await change(field.id, value);
    if (config[key]?.currentValue !== value) throw new Error('Saved option rejected.');
  }
}

export function needsConfirmation(config: ModelConfig, selector: Selector, value: string, conversation: boolean) {
  return conversation && selector.id === config.model.id && selector.currentValue !== value;
}
