# Security policy

## Reporting a vulnerability

Please do **not** report a security problem in a public issue, pull request or
forum post.

Report it privately through GitHub instead: open the **Security** tab of this
repository, then **Report a vulnerability**.

No such button? Private reporting is not enabled yet: open an issue that only
asks the maintainers for a private contact, without any detail of the problem,
and send the report there.

Include, when you can:

- the version of the integration and of Gladys;
- what an attacker can do, and the steps to reproduce it;
- the log lines that help (remove tokens, passwords and addresses first).

The fix ships as a new version of the integration, and the advisory is
published once users can update.

## Supported versions

Only the latest release receives security fixes: update the integration from
Gladys before reporting a problem.

## Scope

In scope: the code of this repository and the Docker image it publishes.

The integration stores nothing under `/data`: the configuration (address of
the box, user name, password) is kept by Gladys and sent to the container at
start. The password never leaves the container in clear: the box receives
salted MD5 or SHA-512 hashes only, over HTTP on the local network (or HTTPS
with the self-signed certificate of the box, not checked). The integration
talks to the box only, never to the Internet, and never writes the password,
its hash, the auth keys nor the session nonces to the logs.

Out of scope: Gladys Assistant itself (see its
[security policy](https://github.com/GladysAssistant/Gladys/security/policy)),
the firmware of the box, and the third-party services and devices the
integration talks to.
