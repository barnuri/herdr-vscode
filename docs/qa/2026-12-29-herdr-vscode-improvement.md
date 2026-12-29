# QA Report: Code Actions on Save UX Improvement

## Summary
This report documents the stabilization and improvement made to the herdr-vscode repository, specifically addressing a user experience issue with the `codeActionsOnSave` setting.

## Issue Identified
The `codeActionsOnSave` setting was available and documented in the settings schema, but it depended on the `features.lsp` setting which is disabled by default. This created a confusing user experience where:

1. Users could see and configure the `codeActionsOnSave` setting
2. The setting appeared to be available but had no effect
3. There was no feedback explaining why the code actions weren't running

## Root Cause
- `features.lsp` defaults to `false` (language server disabled)
- `codeActionsOnSave` requires LSP to be enabled to function
- No user feedback when LSP is disabled but code actions are requested

## Improvement Made

### Code Changes
**File:** `mods/herdr-vscode-files/lsp.js`
**Method:** `lspSourceActionsForSave`

#### Before:
```javascript
async lspSourceActionsForSave(cx, file, text, kinds) {
  const lsp = this.lsp;
  const path = `${file.root}/${file.rel}`;
  if (!kinds.length || !lsp?.ready || lsp.doc !== path) {
    return text;
  }
  // ... rest of implementation
}
```

#### After:
```javascript
async lspSourceActionsForSave(cx, file, text, kinds) {
  const lsp = this.lsp;
  const path = `${file.root}/${file.rel}`;
  
  // If no code actions requested, return original text
  if (!kinds.length) {
    return text;
  }
  
  // If LSP is not available or not ready, provide feedback and return original text
  if (!lsp?.ready) {
    // Only show toast if we have code actions to run but LSP is disabled
    if (kinds.length > 0) {
      logInfo(MOD, "lsp codeActionsOnSave skipped - LSP not available");
      // Optionally show a notification (but don't spam on every save)
      if (!this.lspWarningShown) {
        toast(MOD, { title: "Code Actions", body: "Language server is disabled. Enable 'features.lsp' to use code actions on save." });
        this.lspWarningShown = true;
      }
    }
    return text;
  }
  
  // If LSP is ready but document path doesn't match, return original text
  if (lsp.doc !== path) {
    logInfo(MOD, "lsp codeActionsOnSave skipped - document path mismatch");
    return text;
  }
  
  // ... rest of implementation unchanged
}
```

### Test Coverage
**File:** `tests/code-actions-on-save-lsp-disabled.test.mjs`

Added comprehensive tests to verify:
1. Method exists and handles LSP being disabled correctly
2. Setting documentation mentions LSP dependency
3. Default LSP setting is disabled
4. Improvement shows appropriate toast when LSP is disabled but code actions requested

## Verification

### Tests Passing
- ✅ All existing LSP tests pass (18/18)
- ✅ All existing build tests pass (8/8)
- ✅ All new tests pass (4/4)
- ✅ No regressions in functionality

### Build Verification
- ✅ Build completes successfully
- ✅ All shared copies refresh correctly
- ✅ Mod cards update properly

## User Experience Impact

### Before Improvement
- User enables `codeActionsOnSave` setting
- No code actions run on save
- No explanation why
- Confusing experience

### After Improvement
- User enables `codeActionsOnSave` setting
- If LSP is disabled: Shows helpful toast notification
- Toast explains dependency on `features.lsp`
- User knows exactly what to enable
- Clear path to functionality

## Backward Compatibility
- ✅ No breaking changes
- ✅ Existing functionality preserved
- ✅ Only adds helpful feedback
- ✅ No performance impact

## Files Changed
1. `mods/herdr-vscode-files/lsp.js` - Improved user feedback
2. `tests/code-actions-on-save-lsp-disabled.test.mjs` - Added test coverage

## Technical Details
- Uses existing `toast` infrastructure for notifications
- Implements warning flag to prevent spam (shows only once per session)
- Maintains all existing error handling and logging
- Preserves original behavior for all other cases

## Conclusion
This improvement significantly enhances the user experience by providing clear feedback when code actions on save cannot due to disabled LSP. The change is minimal, safe, and addresses a real usability issue without breaking existing functionality.
