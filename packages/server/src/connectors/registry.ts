import type { Connector } from "./connector";

/** The Connectors the server knows, one per Source. */
export class ConnectorRegistry {
  readonly #connectors = new Map<string, Connector>();

  constructor(connectors: Iterable<Connector> = []) {
    for (const connector of connectors) this.register(connector);
  }

  register(connector: Connector): void {
    const id = connector.source.id;
    if (this.#connectors.has(id)) throw new Error(`a Connector for Source "${id}" is already registered`);
    this.#connectors.set(id, connector);
  }

  get(sourceId: string): Connector | undefined {
    return this.#connectors.get(sourceId);
  }

  all(): Connector[] {
    return [...this.#connectors.values()];
  }
}
