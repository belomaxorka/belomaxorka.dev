# belomaxorka.dev

Personal site of Roman Kelesidis (belomaxorka): **https://belomaxorka.dev**. The whole page is a server rack in my
home lab.

The primary repository is on my Forgejo: **https://git.belomaxorka.dev/belomaxorka/belomaxorka.dev**. The
[GitHub repository](https://github.com/belomaxorka/belomaxorka.dev) is a read-only mirror; please open issues and pull
requests on Forgejo.

## How it works

The pages are rendered by [site-api](https://git.belomaxorka.dev/belomaxorka/site-api) (Go, `html/template`) with live
data from Koito, Gatus, NUT, Proxmox, Wakapi, GitHub, Telegram and the [otoring](https://webring.otomir23.me) webring
(its README has the table of sources). Everything works with JavaScript off; [htmx](https://htmx.org) refreshes the
live units and [Alpine.js](https://alpinejs.dev) handles the interface state. The repository has no build step: it runs as it is, and
CI minifies the scripts and the stylesheets of the copy it ships (`tools/build`). The guestbook's form
asks [hCaptcha](https://www.hcaptcha.com)'s captcha, whose script comes from hcaptcha.com only once the form is touched;
without JavaScript, the light version's form takes messages.

- `templates/`: the page, one template per rack unit in `units/`, the light version for old browsers in `lite/`,
  the infrastructure page (`infra.html`)
- `content/*.yaml`: racks, contacts, buttons, links and other lists; `content/memes/`: the pictures of
  [infra.belomaxorka.dev](https://infra.belomaxorka.dev)
- `i18n/en.json`: the texts
- `assets/`: CSS, scripts, fonts, 88x31 buttons; `88x31/`: my own buttons
- `index.html`: the fallback page for when site-api is down
- `tools/`: CI checks, the 88x31 and link preview generators, a screenshot script (not deployed)

## Run locally

```sh
git clone https://git.belomaxorka.dev/belomaxorka/site-api ../site-api
cd ../site-api && go run ./cmd/site-api -site ../belomaxorka.dev -addr 127.0.0.1:8090
```

Open http://127.0.0.1:8090; site-api picks up template and content changes by itself.

## Deploy

A push to `main` runs CI: the theme and unit checks in `tools/`, then the scripts and stylesheets are minified in a copy
of the commit and `site-api -check` renders every page of it. Only then that copy is shipped to the server.

## License

Code: [MIT](LICENSE). Fonts in `assets/fonts/`: SIL Open Font License 1.1, see
[assets/fonts/LICENSE.md](assets/fonts/LICENSE.md).
