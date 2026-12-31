# Résilience de l’hébergement JessieMessage

Ce document est un plan de mise en œuvre, pas la preuve d’une reprise en production.
Le fichier `ops/systemd/jessiemessage.service.example` est un **gabarit** pour un
hôte Linux administrable séparé. Il n’est pas destiné à l’hébergement mutualisé.

## Diagnostic et limites actuelles

- Les deux noms de domaine desservent le même service Node ; ils ne constituent
  pas deux instances indépendantes. Le contrôle GitHub signale une redirection,
  mais ne donne pas la cause du refus côté hébergement.
- Le 9 novembre, un incident antérieur a impliqué une modification de
  l’identifiant du périphérique de stockage et un garde d’intégrité. Le code
  possède une attestation authentifiée pour deux identifiants vérifiés. Un nouvel
  identifiant peut nécessiter une nouvelle vérification. Il faut consulter les
  journaux du démarrage actuel avant de conclure que c’est le même incident.
- Le contrôle externe ne doit jamais considérer une page de maintenance HTTP 200
  comme un service disponible. Conserver les contrôles JSON, no-store et sans cookie.

## 1. Reprise immédiate, sans effacer les données

1. Dans le Manager, relever le statut du service Node et la fin du journal
   d’exécution. Conserver ces éléments dans un emplacement privé. Ne jamais
   publier de secrets, de journaux bruts ou de données clients.
2. Si le service est arrêté, confirmer la révision, le lanceur privé, le port,
   le runtime et les dépendances. Vérifier la dernière sauvegarde utilisable.
   En cas de refus d’intégrité, ne pas supprimer une attestation ni contourner
   les contrôles. Vérifier séparément les bases, fichiers et empreintes avec la
   procédure d’exploitation qualifiée pour cette révision.
3. Après validation, effectuer un seul démarrage contrôlé. En cas d’échec,
   arrêter les tentatives répétées et analyser le nouveau journal. Vérifier
   accueil, /api/health et /api/ready ainsi que la version réellement démarrée.
4. Si le site est en maintenance avant l’exécution de Node, ouvrir un ticket
   Infomaniak avec horaires, statut et code d’erreur expurgés. Ne pas modifier
   DNS, données ou secrets pour masquer l’incident.

## 2. Réduire les interruptions sur un serveur administrable

1. Préparer un hôte de recette indépendant, avec un compte dédié et un
   lanceur privé exécutant le démarrage **qualifié** du projet. Les secrets
   restent hors Git et hors journal. Adapter les chemins et vérifier les droits,
   le stockage privé et les contraintes de montage. Ne pas utiliser un compte
   de migration SQL comme compte applicatif.
2. Le gabarit systemd relance le processus après une sortie, avec temporisation
   et limite de cinq démarrages en cinq minutes. Un arrêt explicite par systemd
   n’est pas annulé. Une erreur de configuration marquée 78 par le lanceur
   bloque les tentatives. Adapter et tester le code de sortie réel avant usage.
   Ce mécanisme ne détecte pas un serveur physiquement indisponible ni un
   processus bloqué qui reste vivant.
3. Mettre un contrôle externe indépendant devant l’origine. Distinguer vie HTTP,
   disponibilité SQL et traitements. Alerter sur plusieurs échecs ; ne pas
   relancer Node en boucle quand la base ou le stockage est indisponible.
4. En recette, simuler un arrêt du processus, un arrêt de la base et un
   changement d’identité du stockage. Vérifier : reprise contrôlée du processus,
   refus sûr si les données ne sont pas reconnues, puis diagnostic accessible.
   Ne pas automatiser la réattestation sur le seul numéro de périphérique.

## 3. Tolérer une panne de l’hébergeur

- Prévoir une seconde infrastructure indépendante de l’hôte principal et un
  point de bascule testé. Un second domaine sur le même service ne suffit pas.
- Répliquer ou sauvegarder de manière cohérente la base SQL, les médias chiffrés,
  les métadonnées et les attestations. Conserver les clés dans un coffre
  indépendant, sauvegardé et contrôlé. Tester une restauration isolée.
- Désigner un seul écrivain. Lors d’une bascule, neutraliser l’ancien primaire
  avant de rendre le secours inscriptible ; vérifier l’état des données et les
  identités de stockage. Préparer certificat TLS, nom de domaine et retour
  arrière. Une bascule DNS n’est pas instantanée.
- Fixer les objectifs de perte de données et de délai de reprise avec des essais
  mesurés. Un serveur unique avec redémarrage automatique réduit les arrêts
  applicatifs, mais ne garantit pas la disponibilité pendant une panne d’hôte.

## 4. Mise en service et retour arrière

Comparer coût et complexité d’un serveur principal robuste avec ceux d’un
second serveur indépendant. Choisir et autoriser l’infrastructure avant achat.
Faire une répétition sur données synthétiques, puis sur restauration isolée
autorisée. Ne basculer le trafic qu’après contrôle de la cohérence SQL/médias,
des secrets, des permissions, de la version et des sondes publiques.
Conserver le point de retour et un responsable de décision. En cas d’échec,
ne jamais remettre deux bases en écriture simultanément.

Références : [REPRISE](REPRISE.md), [surveillance](../MONITORING.md),
[diagnostic Node Infomaniak](https://www.infomaniak.com/fr/support/faq/2536/hebergement-web-nodejs-diagnostiquer-et-resoudre-les-erreurs-dexecution-dune-application).
