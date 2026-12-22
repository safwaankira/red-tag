/**
 * Makes the app scroll by itself, whatever Jira does with the iframe.
 *
 * Jira sets the height of the iframe from outside, and turns scrolling off in it. It should
 * grow the frame to fit the content, but when it does not, or shows only part of the frame,
 * everything below the edge is out of reach. The app cannot change the frame, so:
 *
 * - #root always fills the frame and scrolls inside it.
 * - A spacer in the normal flow is kept as high as the content, so that a host that measures
 *   the document still sees the true height and grows the frame. Then nothing scrolls inside.
 * - If the frame did grow but the page around it neither shows the rest nor scrolls to it,
 *   #root shrinks to the part that can be seen.
 *
 * Do not give html, body or #root a height in vh: a frame sized from its content cannot grow then.
 */
export function fitFrame(root: HTMLElement): HTMLElement {
  const content = document.createElement('div');
  root.append(content);
  const spacer = document.createElement('div');
  spacer.setAttribute('aria-hidden', 'true');
  root.after(spacer);

  new ResizeObserver(() => {
    const { paddingTop, paddingBottom } = getComputedStyle(root);
    spacer.style.height = `${Math.ceil(content.offsetHeight + parseFloat(paddingTop) + parseFloat(paddingBottom))}px`;
  }).observe(content);

  /** The part of the frame that the page around it really shows, even from another origin. */
  const visible = () =>
    new Promise<DOMRectReadOnly>((resolve) => {
      const observer = new IntersectionObserver(([entry]) => {
        observer.disconnect();
        if (entry) resolve(entry.intersectionRect);
      });
      observer.observe(root);
    });

  let checking = false;
  const check = async () => {
    // Only when the content fits the frame: otherwise #root scrolls already.
    if (checking || root.scrollHeight > root.clientHeight + 1) return;
    checking = true;
    const before = await visible();
    await new Promise((resolve) => setTimeout(resolve, 200));
    const after = await visible();
    checking = false;
    const cut = after.height > 0 && after.bottom < window.innerHeight - 1;
    // The person scrolled towards a hidden part and the page around did not move.
    if (cut && before.top === after.top && before.bottom === after.bottom) {
      root.style.top = `${after.top}px`;
      root.style.bottom = `${window.innerHeight - after.bottom}px`;
    }
  };
  window.addEventListener('wheel', (e) => e.deltaY > 0 && void check(), { passive: true });
  window.addEventListener('touchmove', () => void check(), { passive: true });
  window.addEventListener('resize', () => {
    root.style.top = '';
    root.style.bottom = '';
  });
  return content;
}
