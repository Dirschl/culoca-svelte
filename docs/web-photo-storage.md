# Öffentliche Webbilder in Frankfurt

Die Bildadressen auf culoca.com, die Permalinks, die Galerie und die Bild-Sitemap bleiben unabhängig vom Speicheranbieter. Der Server prüft die Sichtbarkeit in Supabase und liest zuerst die private Webkopie in Vercel Blob. Bei fehlender Version, Lesefehler oder Zeitüberschreitung vor der Antwort verwendet er die bisherigen Supabase-Buckets. Liefert Blob bereits einen Stream an den Browser, ist ein Quellenwechsel mitten im Stream ausgeschlossen.

## Daten und Zugriff

- Die Felder `path_64`, `path_512` und `path_2048` behalten ihren relativen Supabase-Objektnamen. Der Server bildet daraus pro öffentlichem Foto mit `type_id = 1` den Schlüssel `photos/v1/<UUID>/<Zeitstempel als Ziffern>/<Größe>.<Endung>`. Die Dateinamen müssen zur UUID gehören. Originale, Panoramen und fremde Pfade sind ausgeschlossen.
- Erst nach erfolgreichem Upload in Supabase und bestätigtem Datenbankeintrag werden die erzeugten Varianten in Blob gespiegelt. Fehler der Kopie lassen den Upload gültig. Beim Ersetzen und Drehen aktualisiert die App die Bildversion. Beim Löschen eines Eintrags räumt sie dessen privates Präfix auf. Bei einem Fehler im Aufräumen können private Kopien übrig bleiben.
- Änderungen an `updated_at` wechseln die Version auch bei reinen Metadatenänderungen. In dem Fall und nach einer externen Stapelbearbeitung greift bis zum nächsten Abgleich Supabase. Der Abgleich löscht keine älteren Versionen. Bei direkter Änderung von Dateien außerhalb der App muss auch die Datensatzversion aktualisiert werden.
- Die kleinen Nachbar-Markierungen auf der Karte behalten den direkten Supabase-Pfad, um bei bis zu 300 Markierungen eine zusätzliche Einzelabfrage pro Marker zu vermeiden. Die Hauptbilder, die 512er-Galeriebilder und die eingebetteten Miniaturen nutzen die Bildrouten der Website.
- Nur das Hauptbild ist für die Bildersuche vorgesehen. Vorschaubilder und eingebettete Varianten behalten `X-Robots-Tag: noimageindex`. Die vorhandenen öffentlichen Supabase-Buckets und die Cache-Laufzeiten bereits ausgelieferter Dateien sind beim nachträglichen Sperren von Bildern gesondert zu beachten.

## Betrieb

Im bestehenden Projekt culoca-svelte ist der private Store über die Vercel-Projektidentität (OIDC) in Development und Production verbunden. Nur serverseitig `CULOCA_BLOB_STORE_ID` setzen. Ein statischer `BLOB_READ_WRITE_TOKEN` verhindert die Verwendung dieses Stores. Für einen Rückfall `CULOCA_BLOB_DISABLED=1` setzen und neu deployen. Das deaktiviert auch das Schreiben und Aufräumen der privaten Kopien. Die Datenbank und die Supabase-Dateien bleiben erhalten.

Bei einem neuen Abruf zeigt `Server-Timing` die Quelle. Bei einem CDN-Treffer kann dieser Wert vom ursprünglichen Abruf stammen. Zur Diagnose zusätzlich `x-vercel-cache`, `X-Robots-Tag`, Content-Type und Prüfsumme vergleichen.

## Abgleich mit Node 24

Im Projektverzeichnis mit lokaler Supabase-Serverkonfiguration und gültiger Vercel-Entwicklungsidentität arbeiten. Geheimnisse und Prüfprotokoll in einem geschützten Verzeichnis außerhalb des Git-Arbeitsbaums aufbewahren. Der erste Aufruf ermittelt nur die Anzahl öffentlicher Dateien.

```sh
node --env-file=.env --env-file=.env.local tools/sync-web-pictures.mjs
```

Vor dem Schreiben Ziel-ID, Anzahl, Transfervolumen und verfügbares Guthaben prüfen. Das Beispiel nimmt an, dass die temporäre Datei unter OIDC_ENV die Projektidentität und die Store-ID enthält und STORE_ID die separat geprüfte ID des Ziel-Stores ist.

```sh
EXPECTED_BLOB_STORE_ID="${STORE_ID:?}" PHOTO_SYNC_LIMIT=12120 PHOTO_SYNC_BYTES=3000000000 \
  PHOTO_SYNC_LOG="${HOME}/.culoca/web-photos.jsonl" PHOTO_SYNC_WORKERS=4 \
  node --env-file=.env --env-file=.env.local --env-file="${OIDC_ENV:?}" tools/sync-web-pictures.mjs --apply
```

Das Zielverzeichnis für das Protokoll muss existieren. Das Dateilimit gilt für den gesamten ausgewählten Bestand, das Bytelimit für die Quelldaten des jeweiligen Laufs. Beides sind technische Grenzen des Skripts. Die Abrechnung von Speicher, Lese- und Schreibvorgängen sowie Transfer erfolgt separat. Die Verifikation liest jede neue private Kopie zurück und vergleicht SHA-256. Beim Wiederholen mit demselben Protokoll werden passende Objekte mit bestätigter Größe und ETag übersprungen. Vorhandene abweichende Dateien werden gemeldet und nicht überschrieben.
