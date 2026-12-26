# Known gaps in the v2 candidate

What the fork's v1 `main` (`63ee14a16`) does and the v2 candidate does not.

## MCP sign-in (OAuth)

v1 can sign in to MCP servers that require OAuth. v2 cannot, so such a server does not work after the switch. Servers
that need no OAuth sign-in are still supported.

- **Decision:** the user chose on 26 December 2026 to leave it out for now.
- **Why it is safe today:** no MCP server was found in the user settings or the projects' settings.
- **Saved sign-in:** leave `~/.ultimate/mcp-oauth.json` where it is. Do not open, move or delete it at the switch.
- **To add it later:** port `1a3a7fda0` and `04ed5d9d1`, about 370 lines plus tests. It handles sign-in tokens, so only
  Claude writes and reviews it.

## Minor differences

- Handling for browsers that block storage (`0ec61ee8f`).
- Git errors shown in workspace info (`630315aee`).
- The codemode hint that names a result's shape when a script fails (`2e337df67`).
