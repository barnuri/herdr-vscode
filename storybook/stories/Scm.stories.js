import { expect, userEvent, within } from 'storybook/test';
import { createVm } from '../../shared/vm-scm-web.js';
import { mountScm } from '../../web/client/scm/dom.js';
import { scmHost } from './fixtures.js';

export default {
  title: 'Web/Source Control',
  render(args) {
    const root = document.createElement('div');
    root.className = 'sidebar-body';
    const vm = createVm(scmHost(args), { repo: '/workspace/clock' });
    vm.state.busy = Boolean(args.loading);
    mountScm(root, vm);
    if (args.loading) { return root; }
    if (args.layout) {
      void vm.actions.openDiff('src/lib/time/clock.js', false);
    } else {
      void vm.refresh();
    }
    return root;
  },
};

export const Tree = {
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('lib/time')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'View as List' }));
    await expect(canvas.queryByText('lib/time')).toBeNull();
    await userEvent.click(canvas.getByRole('button', { name: 'View as Tree' }));
    await expect(canvas.getByText('lib/time')).toBeVisible();
  },
};
export const List = { args: { view: 'flat' } };
export const Loading = { args: { loading: true } };
export const Empty = { args: { files: [] } };
export const Error = { args: { error: 'Cannot read repository status.' } };
export const DisabledCommit = {
  args: { files: [' M src/index.js'], smart: false },
  async play({ canvasElement }) {
    await expect(await within(canvasElement).findByRole('button', { name: 'Commit' })).toBeDisabled();
  },
};
export const Narrow = { globals: { viewport: { value: 'narrow' } } };
export const InlineDiff = { args: { layout: 'inline' } };
export const SplitDiff = {
  args: { layout: 'split' },
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    const divider = await canvas.findByRole('separator');
    divider.focus();
    await userEvent.keyboard('{ArrowRight}');
    await expect(canvas.getByRole('separator')).toHaveAttribute('aria-valuenow', '55.00');
    canvas.getByRole('separator').focus();
    await userEvent.keyboard('{ArrowLeft}');
    await expect(canvas.getByRole('separator')).toHaveAttribute('aria-valuenow', '50.00');
  },
};
