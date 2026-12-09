# GSD-T: Version Update All — Update GSD-T and All Registered Projects

You are updating the GSD-T package to the latest version from npm and applying it to the global installation and all registered projects.

## Step 1: Update

`gsd-t update` installs the latest release from npm, then updates the global install and every registered project. It halts if npm fails.

```bash
gsd-t update
```

## Step 2: Report

Show the user what version was installed, how many projects were updated, and confirm success.

If the update fails, show the error and stop. A permissions error means the global npm folder is not writable by this user: report that; don't rerun with `sudo`, which leaves root-owned files behind.

$ARGUMENTS
