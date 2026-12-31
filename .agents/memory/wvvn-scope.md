---
name: Werksverkauf und Vernichtung
description: Bestätigter Integrationsumfang, gemeinsame Artikel und sichere Behandlung historischer Scannerlisten.
---

„Werksverkauf / Vernichtung“ ist ein eigenes Modul der bestehenden COMET-App, einschließlich Berechtigungsvergabe, Seitenmenü-Konfiguration und Einstellungen. Der Altcode ist eine funktionale Vorlage; Funktionen dürfen verbessert und optimiert werden.

**Why:** Der Nutzer hat ausdrücklich die Integration in das aktuelle Projekt verlangt, keine separate Anwendung.

**How to apply:** Bestehende Anmeldung, Rechteverwaltung, Navigation und Gestaltung verwenden. „Netto“ bezeichnet im Altmodul einen Kundenmerker und ist keine Preis- oder Steuerberechnung.

Die Artikel werden gemeinsam mit der Einlagerung verwendet. Zusätzlich sind freigeschaltete Scannergeräte ohne laufende Benutzeranmeldung gewünscht; „Scanner wie bei der Einlagerung“.

**Why:** Der Nutzer hat die gemeinsamen Artikel und zusätzliche Gerätefreigaben ausdrücklich ausgewählt und die Scannerbedienung mit der Einlagerung verglichen.

**How to apply:** Artikelnummern und vorhandene Zuordnungen nicht durch einen zweiten Artikelstamm ersetzen. Die Gerätefreigabe ist widerrufbar; nicht aus der schlanken Scanneransicht einen unbeschränkten Zugriff auf Stammdaten, Historien, Importe oder Einstellungen ableiten.

Historische offene Listen bleiben als offene Archivlisten erhalten, statt sie automatisch abzuschließen oder einem neuen Gerät zuzuordnen. Historische Daten dürfen nicht unbeabsichtigt erneut per E-Mail versendet werden.

**Why:** Der bereitgestellte Altbestand enthält offene Listen und einen widersprüchlichen Abschlusszeitpunkt bei offenem Status. Es gibt keine Grundlage, den tatsächlichen Arbeitsabschluss zu erfinden oder alte Gerätezuordnungen als neue Freigaben zu übernehmen.

**How to apply:** Widersprüchliche Originalwerte erhalten und die fachliche Unklarheit kennzeichnen. Mehrdeutige EAN-Zuordnungen nicht auf Verdacht übernehmen; bestehende gemeinsame Stammdaten nicht ungeprüft überschreiben.

Vor der ersten Artikelabfrage müssen Scannerbenutzer ausdrücklich „Werksverkauf“ oder „Vernichtung“ und „K-Ware“ oder „Retoure“ auswählen. Netto-Kunde ist optional. Ein einzelner EAN-Scan erfasst ein Stück; manuelle Eingabe verlangt eine Mengenabfrage. VE-EAN bezeichnet eine Verpackungseinheit.

**Why:** Der Nutzer hat diese Reihenfolge und die Unterscheidung zwischen Scannen und manueller Eingabe ausdrücklich klargestellt; bloße vorbelegte Umschalter genügen nicht.

**How to apply:** Ohne bestätigten Vorgang keine Suche oder Erfassung anbieten. K-Ware und Retoure sind Alternativen, keine voneinander unabhängigen Merkmale. Nach Abschluss stehen Artikel und Mengen in einer Liste bereit, die nur Benutzer mit einer eigenen Bearbeitungsberechtigung korrigieren können.

Abgeschlossene Listen müssen berechtigte Benutzer bearbeiten und löschen können; das umfasst auch abgeschlossene importierte Archivlisten. Historische offene Archivlisten werden dadurch nicht automatisch abgeschlossen.

**Why:** Der Nutzer hat erneut ausdrücklich verlangt: „Ich muss die abgeschlossenen Listen auch bearbeiten können, oder löschen können als berechtigter User.“ Die vorherige Beschränkung auf neue Listen ließ den hauptsächlich importierten Bestand nicht bearbeiten.

**How to apply:** Bearbeiten und Löschen als getrennte Berechtigungen behandeln; das Recht zum Entfernen eigener offener Scannerpositionen berechtigt nicht zum Löschen ganzer abgeschlossener Listen. Änderungen und Löschungen mit Grund und ursprünglichem Stand nachvollziehbar halten. Bereits versandte Berichte unverändert bewahren, laufende/ungeklärte Versandzuordnungen schützen und gelöschte Listen nicht künftig melden. Korrigierte Archivlisten weiterhin nicht automatisch versenden.

Tageslisten sollen automatisch um 00:00 Uhr an einen einstellbaren Verteiler gehen, getrennt nach Werksverkauf und Vernichtung; eine gemeinsame E-Mail wäre ebenfalls zulässig.

**Why:** Der Nutzer hat Mitternacht ausdrücklich als Tagesabschluss vorgegeben.

**How to apply:** Den gerade abgeschlossenen lokalen Kalendertag melden, nicht versehentlich den neuen Tag. Historische Importlisten weiterhin nicht erneut automatisch melden. Ein fehlender Verteiler darf nicht durch eine geratene Empfängeradresse ersetzt werden.

Die Erfassung muss mit dem Zebra TC53E (Hardwarescanner des MDE) funktionieren.

**Why:** Der Nutzer meldete, dass Scannen mit seinem Gerät nicht funktioniert.

**How to apply:** Scans nicht von Enter oder einzelnen Tastenereignissen abhängig machen (Android/DataWedge liefert beides nicht zuverlässig). Ob die Korrektur auf dem echten Gerät wirkt, ist erst nach Nutzerrückmeldung belegt.

Vor Beginn einer Liste gibt es ein Bemerkungsfeld; die Bemerkung muss in der Bericht-Mail und in der Excel-/CSV-Datei stehen.

**Why:** Ausdrückliche Anforderung des Nutzers.

**How to apply:** Bei neuen Ausgaben oder Berichtsformaten die Bemerkung mitführen und Listen mit unterschiedlicher Bemerkung nicht zusammenfassen.

Live-Daten des Moduls dürfen nicht zwischengespeichert werden, und eine fehlende aktive Liste gilt erst nach frischer Serverabfrage als geschlossen.

**Why:** Der Nutzer sah auf seiner Installation nicht aktualisierte Listen und „nicht mehr offen“ trotz offener Liste; in der Entwicklung nicht reproduzierbar, ein alter Zwischenstand ist die unbestätigte Vermutung.

**How to apply:** Bei erneutem Auftreten zuerst Antwort-Header und Proxy des eigenen Servers prüfen.
