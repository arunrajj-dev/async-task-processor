export type SetTimer = (callback: () => void, ms: number) => () => void;
export const setTimer: SetTimer = (callback, ms) => {
  const timer = setTimeout(callback, ms);
  return () => clearTimeout(timer);
};
