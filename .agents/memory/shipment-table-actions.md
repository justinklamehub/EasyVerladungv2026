---
name: Verladungsbuttons und Statusfolge
description: Nutzerentscheidung zur Bedeutung von „Auf dem Hof“ und getrennten Aktionsrechten.
---

Für den Weiter-Button gilt die Folge „Angemeldet → Angekommen → in Verladung → Verladen“. „Auf dem Hof“ war die Beschreibung des Ankunftsschritts; der Nutzer hat ausdrücklich „Angekommen beibehalten“ ausgewählt.

**Why:** Eine Umbenennung oder ein zusätzlicher Status wurde als Alternative angeboten und nicht gewählt.

**How to apply:** Keine Migration nach „Auf dem Hof“ und keinen zusätzlichen Schritt einführen. „Erwartet“, „Abgefertigt“ und „Storniert“ nicht ungefragt in diese Folge aufnehmen.

Drucken und Weiter sind getrennt pro Rolle in den Einstellungen freigebbare COMET-Aktionen, unabhängig vom allgemeinen Bearbeitungsrecht.

**Why:** Der Nutzer verlangt getrennt einstellbare Nutzungsberechtigungen für beide Tabellenbuttons; die vorherige COMET-Beschränkung bleibt bestehen.

**How to apply:** Die vorhandene rollenbasierte Rechteverwaltung verwenden, nicht eine zweite Liste von Berechtigungen aufbauen. Ein separates Aktionsrecht darf kein allgemeines Bearbeitungsrecht benötigen oder erteilen.

Beim Setzen auf „Angekommen“ per Schnellauswahl oder Weiter-Button müssen fehlende ATA-Werte mit aktuellem Datum und Uhrzeit ergänzt werden. Bereits vorhandene ATA-Werte bleiben erhalten.

**Why:** Der Nutzer verlangt den automatischen ATA-Eintrag auch für die Schnellauswahl, sofern noch kein ATA eingetragen ist.

**How to apply:** Serverzeit in deutscher Ortszeit verwenden und ATA zusammen mit dem Status speichern. Spätere Weiter-Schritte dürfen die Ankunftszeit nicht erneut setzen.

Verladungen mit ETA-Uhrzeit „00:00“ sollen immer ganz unten stehen, unabhängig von Sortierspalte, Sortierrichtung oder vorhandenem ATA.

**Why:** Der Nutzer verlangt ausdrücklich „immer ganz unten“, nicht nur eine besondere Reihenfolge innerhalb eines Tages.

**How to apply:** Diese Vorrangregel vor die sonstige Tabellen- und ATA-Sortierung setzen; bei Änderungen an Sortierung und Exportreihenfolge beibehalten.

Offene Verladungen aus Vortagen (nicht „Abgefertigt“ und nicht „Storniert“) müssen am heutigen Datum mit angezeigt werden.

**Why:** Der Nutzer verlangt ausdrücklich, dass stehen gebliebene Verladungen aus Vortagen in der Tagesansicht für heute sichtbar bleiben.

**How to apply:** Bei aktivem Datumsfilter, der das heutige Datum einschließt, offene Einträge vor `dateFrom` per `includeCarryover` einbeziehen; abgeschlossene/stornierte Vortageseinträge sowie reine Vergangenheits- oder Zukunftsfilter bleiben unberührt.
