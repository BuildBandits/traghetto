# Self-hosting Traghetto

The self-hosting guide now lives on the product site, in English and Italian:
**https://traghetto.buildbandits.com/docs/self-hosting/**

| Topic                                                                                    | Page                                                                                             |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Deploy on Cloudflare (Deploy button or clone), custom domain, optional settings, removal | [Cloudflare](https://traghetto.buildbandits.com/docs/self-hosting/cloudflare/)                   |
| Microsoft and Google app registrations, first sign-in, connecting accounts               | [App registrations](https://traghetto.buildbandits.com/docs/self-hosting/app-registrations/)     |
| E-mail report: Cloudflare Email Service or SMTP                                          | [E-mail sending](https://traghetto.buildbandits.com/docs/self-hosting/email-sending/)            |
| Inviting people, roles                                                                   | [People](https://traghetto.buildbandits.com/docs/self-hosting/people/)                           |
| Encryption, sign-in protections, hardening, lost second step, free plan limits           | [Security and limits](https://traghetto.buildbandits.com/docs/self-hosting/security-and-limits/) |
| Updating                                                                                 | [Updates](https://traghetto.buildbandits.com/docs/self-hosting/updates/)                         |
| Backup and restore                                                                       | [Backup](https://traghetto.buildbandits.com/docs/self-hosting/backup/)                           |
| Docker / home lab (experimental)                                                         | [Container](https://traghetto.buildbandits.com/docs/self-hosting/container/)                     |

Guides for people who use an installation are under https://traghetto.buildbandits.com/docs/users/.

## Verification status

- Install from a clone (option B) was run end to end on 2026-12-02 with new resources under a
  separate name: secrets before the first deploy, resource provisioning, all migrations,
  `workers.dev` sign-in, second-step setup, the sign-in reset (see Security and limits) and removal.
- Synchronization with real Microsoft 365 and Google accounts runs daily on the maintainer's
  instance.
- Connecting real accounts on a brand-new `workers.dev` install was run on 2026-12-03: setup
  wizard with a new Google client and the existing Microsoft registration, both accounts
  connected, a one-way profile created, previewed and run (copy created, a second run changed
  nothing), read-only switch pausing and blocking the profile, write access restored at once.
  Google accepted the `workers.dev` redirect URI and authorized domain for the published,
  unverified app (see App registrations, Google).
- Not verified yet: the Deploy to Cloudflare button and the update steps for an installation
  made with it (both need the public repository).
