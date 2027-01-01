# Set up connected changelog drafting

Offline drafting needs only the supplied change list. Connected mode requires Linux or macOS, Node.js, `gh`, SOPS with age support, a native age identity, and a GitHub token scoped to the listed repositories with **Contents: read**. For posting, configure an authenticated Slack connector separately; the skill never reads or decrypts a Slack token.

1. In `~/.config/post-deploy-changelog/` (or `$XDG_CONFIG_HOME/post-deploy-changelog/`), create a private directory (`chmod 700`). Copy the fictitious example linked from the skill to `config.json` (`chmod 600`). Set the GitHub aliases and repositories, editorial language and rules, and the proposed Slack channel ID. The channel in the file is a suggestion, not approval to post.
2. Set `secrets_file` and `age_identity_file` to absolute paths owned by you and accessible only to you (`chmod 600` or `400`). Do not keep either file in the skill installation, the current project, or a public repository. Use a native `age1…` recipient; create a dedicated identity with `age-keygen -o <private-key-file>` if one is not provisioned already. Share the public recipient for encryption, never the private identity. Protect the directories containing these files from writes by other users.
3. Create the encrypted JSON with your team's secret provisioning process, or use the command below with `identity_file`, `age_recipient` and `secrets_file` set to your identity path, public recipient and secrets path. Use a trusted local editor with swap and backups disabled. In the editor, replace the sample document with a JSON object containing exactly one string field, `github_token`, then save and exit. Use the same command without `--age "$age_recipient"` to edit the existing file. Never put a token in shell history or run decryption that prints it to the terminal.
   ```sh
   (umask 077
    env -i PATH="$PATH" HOME="$HOME" TERM="${TERM:-dumb}" EDITOR="${EDITOR:-vi}" \
      SOPS_AGE_KEY_FILE="$identity_file" \
      sops --config /dev/null --age "$age_recipient" "$secrets_file")
   ```

   The explicit empty SOPS config prevents project rules from leaving the token unencrypted. The clean environment excludes other recipient settings.
4. From the installed skill run `node "$SKILL_DIR/scripts/preflight.mjs" preflight` (`$SKILL_DIR` denotes its directory). It returns the checked workflow settings, without the secret paths or token. It only checks local files and decryption; a successful compare is the proof of repository access. Check Slack separately using a read-only call to the configured channel with the intended connector; no test message is needed.

`secrets_file` is a SOPS **JSON** document with one encrypted token and native age recipients only. Use a file containing native `age-keygen` identities, blank lines, and comments; plugin identities are rejected before SOPS runs. SOPS receives only the validated key descriptor via `/dev/fd`; if that handoff fails, connected mode stops without calling GitHub. The noninteractive `gh` comparison ignores your normal GitHub CLI configuration and redacts the token from settings and commit output. Keep profile files writable only by you and verify any skill update before granting it access to the profile.

A flat skill store installs by skill name. If migrating an existing same-named installation, verify setup and test the new source in a separate store first; then replace the old installation rather than installing both. Routine skill updates do not need to touch the profile. For rollback, reinstall the previous source rather than keeping two active copies.
