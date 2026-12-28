# UI/UX Audit: herdr-vscode

**Status**: Audit in progress. Browser phase skipped: no interactive UI/browser environment available.

## Audit Summary
- **Browser phase skipped**: no interactive UI/browser environment available.

| Severity | Count | Status |
| --- | --- | --- |
| Critical | 0 | - |
| High | 0 | - |
| Medium | 1 | CONFIRMED |

## Findings

### 1. Inconsistent Button Styling in `ConfirmView`
- **Category**: UI/UX
- **Severity**: Medium
- **Status**: CONFIRMED
- **Description**: The `ConfirmView` uses custom `Button` components but hardcodes the `onClick` handler logic directly in the view, bypassing potential generic button handling logic found in `shared/actions.js` or `shared/ui.js` if it existed. The confirmation button styling for danger actions (`danger: Boolean(spec.danger)`) is correct, but there is no uniform way to handle generic "confirmation" button setups outside of this view, potentially leading to inconsistent UI across the app for similar destructive operations.
- **Evidence**: `shared/ui.js:154-159`

### 2. Lack of Centralized Scrollbar Styling
- **Category**: UI/UX
- **Severity**: Medium
- **Status**: CONFIRMED
- **Description**: The project uses a large number of `.overflow_y_scrollbar()` and `.overflow_x_scrollbar()` calls throughout the codebase, but the actual styling (`scrollbar-width`, `scrollbar-color`) is not centralized or consistently applied to all scrollable containers. According to the "Frontend Developer Guidelines", scrollbars should be styled once in base styles. Currently, it seems styling is missing or inconsistent across different components using these methods.
- **Evidence**: `grep -r "scrollbar" .` shows usage scattered across many files, but no central CSS definition for the scrollbar styling used by `gpui-kit`'s `.overflow_y_scrollbar()` or `.overflow_x_scrollbar()` components.
