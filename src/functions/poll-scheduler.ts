export type PollSchedulerItem = {
    id: string;
    guildId: string;
};

export type PollSchedulerRepository = {
    findPollsToProcess(now: Date): Promise<PollSchedulerItem[]>;
};

export async function processPollSchedulerTick(
    input: { now: Date },
    dependencies: {
        repository: PollSchedulerRepository;
        processPoll: (poll: PollSchedulerItem, now: Date) => Promise<void>;
        reportError?: (poll: PollSchedulerItem, error: unknown) => void;
    },
) {
    const polls = await dependencies.repository.findPollsToProcess(input.now);
    for (const poll of polls) {
        try {
            await dependencies.processPoll(poll, input.now);
        } catch (error) {
            dependencies.reportError?.(poll, error);
        }
    }
}

export function startPollScheduler(dependencies: {
    runTick: () => Promise<void>;
    reportError?: (error: unknown) => void;
    intervalMilliseconds?: number;
    setInterval?: (callback: () => void, delay: number) => unknown;
    clearInterval?: (handle: unknown) => void;
}) {
    const intervalMilliseconds = Math.min(dependencies.intervalMilliseconds ?? 60_000, 60_000);
    const setInterval = dependencies.setInterval
        ?? ((callback: () => void, delay: number) => globalThis.setInterval(callback, delay));
    const clearInterval = dependencies.clearInterval
        ?? (handle => globalThis.clearInterval(handle as ReturnType<typeof globalThis.setInterval>));
    let running = false;

    const run = async () => {
        if (running) return;
        running = true;
        try {
            await dependencies.runTick();
        } catch (error) {
            dependencies.reportError?.(error);
        } finally {
            running = false;
        }
    };

    void run();
    const handle = setInterval(() => { void run(); }, intervalMilliseconds);
    return () => clearInterval(handle);
}
