export class Loading {
  private fill = document.querySelector<HTMLDivElement>('.loading-fill')!;
  private text = document.querySelector<HTMLDivElement>('.loading-text')!;
  private root = document.getElementById('loading')!;

  set(progress: number, message?: string) {
    this.fill.style.width = `${Math.round(progress * 100)}%`;
    if (message) this.text.textContent = message;
  }

  error(message: string) {
    this.text.textContent = message;
    this.text.style.color = '#ff8a8a';
  }

  done() {
    this.set(1);
    this.root.classList.add('done');
    setTimeout(() => this.root.remove(), 1000);
  }
}

export const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
