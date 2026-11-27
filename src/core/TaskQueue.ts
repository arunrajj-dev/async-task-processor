export class TaskQueue<T extends { id: string }> {
  #items = new Map<string, T>();
  get size() {
    return this.#items.size;
  }
  enqueue(task: T) {
    this.#items.set(task.id, task);
  }
  dequeue(): T | undefined {
    const entry = this.#items.entries().next();
    if (entry.done) return;
    this.#items.delete(entry.value[0]);
    return entry.value[1];
  }
  remove(id: string) {
    return this.#items.delete(id);
  }
}
