PO VKUSU RECIPE SCALER
======================

Download the npm tarball from the latest release.
  https://github.com/DavidVoitenko/po-vkusu-scaler/releases/latest

Read the full guides in 15 languages.
  https://github.com/DavidVoitenko/po-vkusu-scaler/tree/main/guides

A local recipe calculator for scaling ingredient amounts by servings or cooked
weight. This release contains the CLI and the TypeScript domain API.

Install a downloaded package
-----------------------------
Use a separate npm project directory for the release tarball.
Replace FILE.tgz with the downloaded filename.

  npm install ./FILE.tgz
  npm exec -- po-vkusu demo servings 3

The tarball includes the executable, the TypeScript API, and a fictional
example. Result JSON can contain recipe titles and ingredient notes. Review
it before sharing.

Try it from a clone
-------------------
Requires Node.js 22 or later.

  git clone https://github.com/DavidVoitenko/po-vkusu-scaler.git
  cd po-vkusu-scaler
  npm ci
  npm run build
  npm run --silent demo

Use node bin/po-vkusu.mjs --help for the available options. Once installed,
the same CLI is available as po-vkusu. Its output is JSON. The fictional recipe
in examples/demo-recipe.json is a reusable input example. Pass - to read the
recipe from standard input.

The calculator starts from the original quantities each time. It keeps amounts
such as “to taste” as text, flags amounts needing review, and distinguishes
measured cooked weight from an estimate. It preserves the input recipe.

TypeScript API
--------------
The package exports scaleRecipe, normalizeMeasuredYield, parseQuantity, and
recipeSchema. It includes TypeScript declarations. See the example input and
npm test for the expected arguments and behavior.

Quick starts
------------
Run node bin/po-vkusu.mjs guide ru for the Russian instructions. Available
languages: en, ru, uk, es, pt, de, fr, it, pl, nl, sv, tr, hi, fil, id.

MIT license. Published by Davyd Voitenko.
