# Testing principles

- Test each behavior thoroughly in the package that owns it.
- Test interactions between packages with a small number of
  representative scenarios. Avoid repeating a package's entire
  test matrix through its callers.
- Test observable behavior. Keep tests independent of implementation
  details so internal refactoring does not require unnecessary
  test changes. For height-changing interactions, include browser checks that
  the user's anchor or reading position stays stable, not only DOM presence.
- Prefer real, inexpensive dependencies such as temporary files
  and directories. Use test doubles when dependencies are external,
  expensive, nondeterministic or difficult to exercise safely.
- Keep test setup proportional to what each scenario requires.
- Introduce abstractions for meaningful component boundaries.
  Avoid adding interfaces solely to accommodate mocks.

For example, the configuration package should cover file discovery,
precedence, parsing and validation. The executable should verify
argument handling, successful startup and representative failure
behavior, including exit codes and diagnostic output.

Use ephemeral ports for listeners and temporary databases for storage
so integration tests can run independently.
