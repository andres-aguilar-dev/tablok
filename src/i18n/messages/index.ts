import * as common from "./common";
import * as connection from "./connection";
import * as diagram from "./diagram";
import * as dialogs from "./dialogs";
import * as lib from "./lib";
import * as query from "./query";
import * as settings from "./settings";
import * as shell from "./shell";
import * as sidebar from "./sidebar";

/** Catalogue per language, one namespace per area of the app. `es` is typed against `en`: a missing key fails the typecheck */
export const messages = {
  en: {
    common: common.en,
    connection: connection.en,
    diagram: diagram.en,
    dialogs: dialogs.en,
    lib: lib.en,
    query: query.en,
    settings: settings.en,
    shell: shell.en,
    sidebar: sidebar.en,
  },
  es: {
    common: common.es,
    connection: connection.es,
    diagram: diagram.es,
    dialogs: dialogs.es,
    lib: lib.es,
    query: query.es,
    settings: settings.es,
    shell: shell.es,
    sidebar: sidebar.es,
  },
};

export type Messages = (typeof messages)["en"];
