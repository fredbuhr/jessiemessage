# Garde de remontage pour JessieMessage 1.16.1

**État : actif sur Infomaniak depuis le 31 décembre 2026.** Le Manager lance le wrapper privé avant le lanceur original. Le redémarrage a affiché `CURRENT_1161_OK` ; les deux domaines ont réussi les huit [contrôles publics](verification-proofs/jm1161/hosted-remount-guard-20261231.json). Ce garde traite un changement d'identifiant du périphérique de stockage, pas une panne générale de l'hébergeur.

La [PR 155](https://github.com/fredbuhr/jessiemessage/pull/155) a été fusionnée après [CI 5/5](https://github.com/fredbuhr/jessiemessage/actions/runs/53044158503) et [qualification du garde](https://github.com/fredbuhr/jessiemessage/actions/runs/53044124833). Le prévol réel a réussi sans renouveler d’attestation ; la rotation automatique sur un futur remontage n'a été testée que sur des données fictives.

## Pourquoi

Après un changement de périphérique, les répertoires conservaient leurs inodes et les attestations signées étaient intactes, mais le contrôle de stockage rejetait le nouveau périphérique. Le service redémarrait en boucle. Un redémarrage seul ne rétablit pas l'identité. La cause exacte du changement de périphérique n'est pas établie.

## Comportement proposé

Le lanceur Python, **uniquement si l'administrateur l'active**, vérifie l'empreinte SHA-256 du garde local et prend un verrou privé. Il exécute le garde hors ligne avant le lanceur original. Aucun code n'est téléchargé au démarrage.

- Si les deux attestations sont déjà valides pour la base, aucune écriture de stockage n'est effectuée. Le lancement ordinaire reste chargé de ses propres vérifications.
- Si les deux attestations sont périmées, le garde exige les attestations signées d'origine, les mêmes inodes, l'identité historique attendue par SQL, des répertoires privés, un inventaire intégral authentifié et au moins un média authentifié dans chaque catégorie. Il vérifie aussi l'absence d'opérations en attente, la stabilité des fichiers et des lectures SQL, et l'absence d'écoute sur le port de l'application.
- Il conserve les deux attestations originales sous des noms liés à leur SHA-256, puis remplace atomiquement les deux attestations et exécute le contrôle local avant de démarrer. Les médias et SQL ne sont pas modifiés par le garde.
- Une signature invalide, un inventaire vide ou incohérent, une opération en attente, un état mixte ou une version non reconnue bloque le démarrage. Aucun contournement du contrôle de stockage. Un état partiellement renouvelé exige une reprise manuelle avec les empreintes des originaux sauvegardés.

## Périmètre et activation

Le garde est lié au code applicatif `d8ae2142ac750f9bf830e23f409587140fce1614` (arbre `61486a65712ce84248a86837c54602d1bc03d8d5`), à Node 24.22.1, au lanceur et au reçu 1.16.1 vérifiés. Toute nouvelle version doit régénérer et requalifier ces épingles. L'installation attend les deux fichiers privés `jm-remount-guard1161.mjs` et `jm-start-with-remount-guard1161.py`, chacun en mode 0600, appartenant au compte du service, dans le répertoire privé existant. L'empreinte du garde est inscrite dans le lanceur Python et contrôlée en CI.

Avant une nouvelle activation, vérifier le commit et les SHA-256 des fichiers copiés, l'espace libre, les sauvegardes et le délai de démarrage autorisé par Infomaniak. Conserver les commandes de démarrage et de compilation actuelles. Arrêter le processus dans le Manager, vérifier l'absence d'écoute, puis remplacer **uniquement** la commande d'exécution par :

```text
/usr/bin/python3 /srv/customer/jessiemessage-private/jm-start-with-remount-guard1161.py
```

Démarrer une seule fois. Vérifier les réponses HTTP 200 et les états `ok` / `ready` sur les deux domaines. Si le garde bloque, ne pas effacer d'attestation ni relancer en boucle : examiner son statut et utiliser les originaux sauvegardés pour une reprise manuelle qualifiée. Pour revenir en arrière, arrêter le processus et restaurer la commande d'exécution précédente. Ne supprimer ni les originaux ni les médias.

## Limites

Ce prototype qualifié ne garantit pas la disponibilité pendant une panne générale ou une maintenance de l'hébergeur. Un délai de démarrage trop court peut interrompre l'inventaire ; il faut le vérifier avant toute activation. Le verrou protège les lancements par ce wrapper, pas les processus lancés en dehors de lui. En cas d'échec persistant, les relances de l'hébergeur peuvent continuer : prévoir une alerte externe et une intervention humaine.

Pour couvrir aussi une panne du fournisseur, prévoir un second hébergement indépendant, des sauvegardes restaurées en exercice et une bascule avec un seul écrivain actif. Ne pas faire tourner deux instances sur la même base sans mécanisme de verrouillage et de bascule testé. Le document `docs/resilience-hosting.md` décrit cette autre étape ; aucun hébergement payant n'est créé ici.
