import {PrototypeWorkflow} from './prototype-workflow';

describe('PrototypeWorkflow read-only refresh', () => {
  it('keeps reads serialized and leaves controls enabled until an action is queued', async () => {
    const workflow = new PrototypeWorkflow();
    const order: string[] = [];
    let finishRead!: () => void;
    const read = workflow.run(async () => {
      order.push('read');
      await new Promise<void>(resolve => {finishRead = resolve;});
    }, undefined, undefined, false);
    expect(workflow.busy()).toBe(false);
    let finishAction!: () => void;
    const action = workflow.run(async () => {
      order.push('action');
      await new Promise<void>(resolve => {finishAction = resolve;});
    });
    expect(workflow.busy()).toBe(true);
    expect(order).toEqual(['read']);
    finishRead();
    await read;
    expect(order).toEqual(['read', 'action']);
    expect(workflow.busy()).toBe(true);
    finishAction();
    await action;
    expect(workflow.busy()).toBe(false);
  });
});
