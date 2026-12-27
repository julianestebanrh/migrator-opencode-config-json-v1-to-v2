/** Invalidates asynchronous work whenever its inputs change. */
export class Latest {
  private revision = 0;

  begin(): number {
    return ++this.revision;
  }

  invalidate(): void {
    ++this.revision;
  }

  isCurrent(revision: number): boolean {
    return revision === this.revision;
  }
}
