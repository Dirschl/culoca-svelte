# Webbilder in Frankfurt

Culoca speichert alle aktiven 64er-, 512er- und 2048er-Varianten und die große 360°-Ansicht im privaten Vercel-Blob-Store des Projekts. Supabase hält die Datensätze, Zugriffsrechte und relativen Dateinamen. Originale, Avatare und geteilte Karten sind separat. Der Browser legt neue Originale zunächst im Supabase-Bucket `originals` ab. Der Server übernimmt sie je nach Speichereinstellung nach Hetzner. Scheitert diese Übernahme, bleibt das Original in Supabase erhalten. Webvarianten werden dort nicht mehr angelegt.

## Pfade

- Bestehende Datensätze behalten `<UUID>.<Endung>` in `path_64`, `path_512` und `path_2048`. Die erste Migration hat sie unter `photos/v1/<UUID>/<Zeitstempel>/<Größe>.<Endung>` gespeichert. Nach einer reinen Metadatenänderung wird bei einem Fehltreffer die eindeutige Version im Präfix der UUID ermittelt. Es gibt keine neuen Schreibvorgänge nach v1.
- Neue und ersetzte Webbilder tragen die unveränderliche Version in den drei Feldern als `<UUID>--<Revision>.<Endung>`. Die zugehörigen Objekte liegen unter `photos/v2/<UUID>/<Revision>/<Größe>.<Endung>`. Änderungen an Titel oder GPS verändern den Schlüssel nicht. In der DB stehen keine privaten URLs oder Zugriffstoken.
- Panoramen liegen unter `panoramas/v1/<UUID>/<Panoramadatei>`. Die Datei in `page_settings.panorama.path` hat 2:1-Format mit bis zu 8192 × 4096 Pixeln. Sie ist unabhängig von der flachen Vorschau.
- Die Website liefert Hauptbilder weiterhin unter `/images/<slug>-2048.jpg` aus. Die eingebetteten Varianten unter `/images/embed/images-<Größe>/<Dateiname>` und ähnliche Bilder tragen `noimageindex`. Die Karte fasst gleichzeitige Anfragen an dieselbe Serverinstanz in Gruppen bis 60 IDs zusammen. Das CMS kann private und ausgeblendete Vorschauen authentifiziert für Eigentümer und Administratoren laden.
- Bei Ausfall des privaten Stores werden Abrufe nicht aus einem früheren öffentlichen Bucket bedient. Eine fehlende 64er-Zuordnung darf die eingetragene 512er-Variante verwenden.

## Speichern und Aufräumen

Der Server schreibt eine neue Version und prüft jedes Objekt durch Zurücklesen vor dem Umschalten. Beim Ersetzen muss der bisherige Pfad samt Änderungszeit noch stimmen. Nach der Änderung entfernt er die vorige Version und invalidiert das Bild im CDN. Parallele neue Versionen werden nicht pauschal gelöscht. Bei unklarer Datenbankantwort prüft der Server die Referenzen vor einem Rollback. Nach einer bestätigten Datensatzlöschung räumt er die zugehörigen Varianten auf. Bei gemeldeten Fehlern die Protokolle mit dem aktuellen Bestand vergleichen. Niemals pauschal alle Dateien eines Präfixes löschen.

## Wartung

Node 24 und die Vercel-OIDC-Identität des verbundenen Projekts verwenden. Der Store wird mit `CULOCA_BLOB_STORE_ID` ausgewählt. Ein gleichzeitig gesetzter statischer `BLOB_READ_WRITE_TOKEN` verhindert den Zugriff. Temporäre Zugangsdaten außerhalb des Repositorys halten. Development und Production verwenden denselben privaten Store.

```sh
node --env-file=.env --env-file=.env.local --env-file="${OIDC_ENV:?}" tools/sync-web-pictures.mjs
node --env-file="${OIDC_ENV:?}" tools/repair-missing.mjs
node --env-file="${OIDC_ENV:?}" tools/repair-missing.mjs --id UUID --apply
```

Der erste Aufruf vergleicht alle aktiven Varianten und meldet fehlende oder unzugeordnete Objekte. Der zweite listet fehlende Pfade. Beim dritten Aufruf werden fehlende Varianten erzeugt, vorhandene Bilddaten bytegleich übernommen und die Pfade zusammen aktualisiert. Die automatische Ausrichtung verwendet das Original und schreibt erst mit `--apply`. Den Panorama-Editor für 360°-Bilder verwenden. Historische Skripte und SQL-Dateien für die alten Supabase-Buckets sind für diesen Bestand ungeeignet.

Bei einer Störung nur auf einen Build zurückgehen, der beide Blob-Pfadvarianten lesen kann. Der frühere Pilot mit Supabase-Rückfall kennt keine v2-Pfade.
