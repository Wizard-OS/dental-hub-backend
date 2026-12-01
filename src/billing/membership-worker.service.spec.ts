import { MembershipWorker } from './membership-worker.service';

describe('Membership worker lifecycle', () => {
  it('shares an in-flight run and waits for it before shutdown', async () => {
    let finish: () => void = () => undefined;
    const work = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const maintenance = { tick: jest.fn().mockReturnValue(work) };
    const worker = new MembershipWorker(maintenance as never);

    const first = worker.runOnce();

    expect(worker.runOnce()).toBe(first);
    expect(maintenance.tick).toHaveBeenCalledTimes(1);

    let stopped = false;
    const shutdown = worker.onApplicationShutdown().then(() => {
      stopped = true;
    });

    await Promise.resolve();
    expect(stopped).toBe(false);
    finish();
    await shutdown;
    expect(stopped).toBe(true);
    await worker.runOnce();
    expect(maintenance.tick).toHaveBeenCalledTimes(2);
  });
});
