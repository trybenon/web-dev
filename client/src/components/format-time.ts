/** Время фильма: 5:07, а с часами — 2:33:10. */
export function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  const twoDigits = (value: number) => String(value).padStart(2, "0");

  const tail = twoDigits(whole % 60);
  return hours > 0
    ? `${hours}:${twoDigits(minutes)}:${tail}`
    : `${minutes}:${tail}`;
}
