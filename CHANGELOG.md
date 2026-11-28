# Journal des versions

Chaque version publiée (étiquette `vX.Y.Z`) produit les images `ghr-api`, `ghr-worker`, `ghr-web`, `ghr-migrate` et `ghr-installer`, leur inventaire de composants (SBOM), un rapport de vulnérabilités et les scripts `install.sh` / `install.ps1` (workflow Release, ADR-080, ADR-081).

## Non publié

### Ajouts

- Évaluation (ex-« Entretiens », ADR-085) : le collaborateur saisit lui-même ses objectifs de l'année, avec leur pondération, pendant son auto-évaluation ; le total ne peut jamais dépasser 100 % (l'écran affiche ce qui reste à répartir) et doit faire 100 % à l'envoi du manager. La partie « Entretiens » s'appelle désormais « Évaluation » partout à l'écran, dans les e-mails et les exports (français, anglais, arabe).
- Serveur d'envoi propre à chaque client (ADR-084) : l'administrateur du client règle son serveur SMTP (Notifications → Serveur d'envoi), envoie un e-mail de test, puis l'active ; ses e-mails partent alors par ce serveur, avec son adresse. Mot de passe chiffré par la clé du client, connexion chiffrée obligatoire, réseau interne refusé par défaut. Le SuperAdmin en voit l'état (onglet Messagerie de la fiche client). Migration `20261127090000_tenant_mail_servers`.
- Assistant d'installation et d'exploitation web (`apps/installer`, ADR-081) pour trois cibles : serveur Linux, poste Windows et poste de développeur. Il est disponible en français, en anglais et en arabe.
- Opérations couvertes : installation, mise à jour avec retour arrière automatique, sauvegarde et restauration, paramètres, comptes SuperAdmin, diagnostic, kit de récupération et désinstallation.
- Sauvegardes : modes ponctuels `--once`, `--list` et `--restore` dans `backup-loop.sh`.
- PostgreSQL du poste de développeur dans Docker : `pnpm dev:deps --db` (port 5433).

### Corrections

- Pile de référence : les sauvegardes attendent la fin des migrations, pour éviter une première sauvegarde vide et une fausse alerte de restauration.
