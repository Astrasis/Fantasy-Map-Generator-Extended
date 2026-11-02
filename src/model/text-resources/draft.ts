import { type TextSettings, textSettingsSchema } from "./schema";

export class TextResourceDraft {
  value: TextSettings;
  private previous: string[] = [];
  private next: string[] = [];
  private checkpointValue: string;
  private applied: string;
  constructor(value: TextSettings) {
    this.value = structuredClone(value);
    this.applied = this.checkpointValue = JSON.stringify(this.value);
  }
  get dirty(): boolean {
    return JSON.stringify(this.value) !== this.applied;
  }
  get canUndo(): boolean {
    return this.previous.length > 0;
  }
  get canRedo(): boolean {
    return this.next.length > 0;
  }
  discardRedo(): void {
    this.next.length = 0;
  }
  checkpoint(): void {
    const valid = textSettingsSchema.parse(this.value);
    const next = JSON.stringify(valid);
    if (next === this.checkpointValue) return;
    this.previous.push(this.checkpointValue);
    while (this.previous.length > 20 || this.previous.reduce((sum, item) => sum + item.length * 2, 0) > 16_000_000)
      this.previous.shift();
    this.next.length = 0;
    this.value = valid;
    this.checkpointValue = next;
  }
  undo(): void {
    const previous = this.previous.pop();
    if (!previous) return;
    this.next.push(this.checkpointValue);
    this.value = JSON.parse(previous);
    this.checkpointValue = previous;
  }
  redo(): void {
    const next = this.next.pop();
    if (!next) return;
    this.previous.push(this.checkpointValue);
    this.value = JSON.parse(next);
    this.checkpointValue = next;
  }
  markApplied(): TextSettings {
    this.checkpoint();
    this.applied = this.checkpointValue;
    return structuredClone(this.value);
  }
}
