import { effectScope, nextTick, type EffectScope } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AudioFixError, fixAudio, type FixedAudio } from "./audio-fix";
import { useAudioFix } from "./useAudioFix";

vi.mock("./audio-fix", async (original) => ({
  ...(await original<typeof import("./audio-fix")>()),
  fixAudio: vi.fn(),
}));
vi.mock("./fixed-copies", () => ({
  removeAbandonedCopies: vi.fn(async () => {}),
}));

const film = new File(["фильм"], "film.mkv");
let scope: EffectScope;
let fix: ReturnType<typeof useAudioFix>;
let answer: {
  promise: Promise<FixedAudio>;
  resolve: (fixed: FixedAudio) => void;
  reject: (reason: unknown) => void;
};

function deferred(): typeof answer {
  let resolve!: (typeof answer)["resolve"];
  let reject!: (typeof answer)["reject"];
  const promise = new Promise<FixedAudio>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const copy = () => ({
  file: new File(["копия"], "copy.mp4"),
  remove: vi.fn(async () => {}),
});
const options = () => vi.mocked(fixAudio).mock.lastCall![1];

beforeEach(() => {
  answer = deferred();
  vi.mocked(fixAudio).mockReset().mockReturnValue(answer.promise);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:fixed");
  vi.spyOn(URL, "revokeObjectURL").mockReturnValue();
  scope = effectScope();
  fix = scope.run(useAudioFix)!;
});

afterEach(() => {
  scope.stop();
  vi.restoreAllMocks();
});

describe("useAudioFix", () => {
  it("прогресс, затем адрес копии; второй запуск, пока идёт первый, не нужен", async () => {
    void fix.start(film, 1, "link");
    void fix.start(film, 1, "link");
    expect(fixAudio).toHaveBeenCalledOnce();
    options().onProgress(0.5);
    expect(fix.state.value).toEqual({ status: "running", progress: 0.5 });

    answer.resolve(copy());
    await vi.waitFor(() => expect(fix.state.value.status).toBe("done"));
    expect(fix.url.value).toBe("blob:fixed");
  });

  it("отмена сразу возвращает кнопку, поздний прогресс её не сбивает", async () => {
    void fix.start(film, 1, "link");
    const { signal, onProgress } = options();
    fix.cancel();
    expect(signal.aborted).toBe(true);
    onProgress(0.9);
    answer.reject(signal.reason);
    await nextTick();
    expect(fix.state.value).toEqual({ status: "idle" });
  });

  it("копия пришла уже после отмены — удаляем, а не показываем", async () => {
    void fix.start(film, 1, "link");
    fix.cancel();
    const late = copy();
    answer.resolve(late);
    await vi.waitFor(() => expect(late.remove).toHaveBeenCalledOnce());
    expect(fix.url.value).toBeNull();
  });

  it("ошибка показывает свой текст, и можно повторить", async () => {
    void fix.start(film, 1, "link");
    const error = new AudioFixError("no-space");
    answer.reject(error);
    await vi.waitFor(() =>
      expect(fix.state.value).toEqual({
        status: "failed",
        message: error.message,
      }),
    );
    void fix.start(film, 1, "link");
    expect(fixAudio).toHaveBeenCalledTimes(2);
  });

  it("склейка не вышла — ждём согласия, копия идёт отдельным запуском", async () => {
    void fix.start(film, 1, "link");
    const error = new AudioFixError("needs-copy");
    answer.reject(error);
    await vi.waitFor(() =>
      expect(fix.state.value).toEqual({
        status: "needs-copy",
        message: error.message,
      }),
    );
    expect(fixAudio).toHaveBeenCalledOnce();
    void fix.start(film, 1, "copy");
    expect(options().method).toBe("copy");
  });

  it("сменили фильм — адрес убран сразу, файл удалён после смены", async () => {
    const ready = copy();
    answer.resolve(ready);
    await fix.start(film, 1, "link");
    fix.reset();
    expect(fix.url.value).toBeNull();
    expect(ready.remove).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(ready.remove).toHaveBeenCalledOnce());
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:fixed");
  });
});
