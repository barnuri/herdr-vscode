import { expect, fn, userEvent, within } from 'storybook/test';
import { mountConnection } from '../../web/client/views/connection.js';

export default {
  title: 'Web/Connection',
  args: { reconnectHost: fn() },
  render({ state, reconnectHost }) {
    const root = document.createElement('div');
    mountConnection(root, { subscribeConnection: draw => draw(state), reconnectHost });
    return root;
  },
};

export const Lost = {
  args: { state: { state: 'lost' } },
  async play({ canvasElement, args }) {
    const reconnect = within(canvasElement).getByRole('button', { name: 'Reconnect' });
    reconnect.focus();
    await userEvent.keyboard('{Enter}');
    await expect(args.reconnectHost).toHaveBeenCalledOnce();
  },
};
export const Reconnecting = { args: { state: { state: 'retry', attempt: 3 } } };
