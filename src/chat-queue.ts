// Wait only for earlier turns in this conversation. The cloud inbox and other conversations keep moving.
export function chatQueue() {
  const tails = new Map<string, Promise<void>>();
  return (key: string, run: (queuedMs: number) => Promise<void>, waiting: () => void) => {
    const before = tails.get(key), arrived = Date.now();
    if (before) waiting();
    const turn = (before ?? Promise.resolve()).catch(() => {}).then(() => run(Date.now() - arrived));
    tails.set(key, turn);
    const finished = () => { if (tails.get(key) === turn) tails.delete(key); };
    void turn.then(finished, finished);
    return turn;
  };
}
