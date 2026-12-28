import { expect, userEvent, within } from 'storybook/test';
import { mount } from '../../web/client/views/projects.js';
import { projectHost } from './fixtures.js';

export default {
  title: 'Web/Projects',
  render(args) {
    const root = document.createElement('div');
    mount(root, projectHost(args));
    return root;
  },
};

export const Default = {
  async play({ canvasElement }) {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('3 of 3')).toBeVisible();
    await userEvent.type(canvas.getByRole('searchbox'), 'z');
    await expect(canvas.getByText('1 of 3')).toBeVisible();
    await userEvent.clear(canvas.getByRole('searchbox'));
    await expect(canvas.getByText('3 of 3')).toBeVisible();
  },
};
function shows(text) {
  return async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(text)).toBeVisible();
  };
}

const cacheError = 'Cannot read the project cache.';
export const Loading = { args: { loading: true }, play: shows('Discovering projects…') };
export const Empty = { args: { entries: [] }, play: shows('No projects match.') };
export const Error = { args: { error: cacheError }, play: shows(cacheError) };
export const LongContent = {
  args: { entries: Array.from({ length: 50 }, (_, index) => ({ name: `Calendar ${index} ${'a'.repeat(200)}`, path: `/workspace/calendar-${index}` })) },
};
export const Rtl = { globals: { direction: 'rtl' }, args: { entries: [{ name: 'לוח שנה', path: '/workspace/calendar' }] } };
export const Narrow = { globals: { viewport: { value: 'narrow' } } };
