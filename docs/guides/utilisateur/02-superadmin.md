# Guide SuperAdmin (console éditeur)

> Public : l'éditeur de la plateforme (rôles **SuperAdmin** et **Support**).
> Interface : console `/platform`, distincte de l'espace des clients. Retour au [sommaire](README.md).

---

## 1. Connexion

1. Ouvrez `/platform/login` (**« Connexion SuperAdmin »**), saisissez e-mail et mot de passe → **« Continuer »**.
2. La **double authentification est obligatoire** : à la première connexion, scannez le QR code, saisissez le code à 6 chiffres, puis conservez vos **codes de secours**.
3. Un mot de passe provisoire (créé en ligne de commande, voir § 8) doit être remplacé à la première connexion.
4. La session se ferme après une période d'inactivité ; une action sensible peut redemander votre identité.

## 2. Tableau de bord

Vue d'ensemble de la plateforme, avec des données réelles :
- **clients** actifs ;
- **tenants par statut** (actif, suspendu, archivé) ;
- **licences arrivant à échéance** dans les 30 jours ;
- **activité récente** et **échecs de connexion (24 h)**, avec un lien **« Voir le journal complet »**.

## 3. Clients

Un **client** est l'entité commerciale ; il peut posséder plusieurs **tenants** (production, recette…).

| Action | Comment |
|---|---|
| Créer | **Clients → « Nouveau client »** : raison sociale, contacts. |
| Modifier | Ouvrir la fiche → **« Modifier le client »**. |
| Désactiver / réactiver | Bouton **« Désactiver »** / **« Réactiver »** sur la fiche. |
| Créer un tenant pour ce client | Fiche client → **« Nouveau tenant pour ce client »**. |

## 4. Provisionner un tenant (nouvel espace client)

**Tenants → « Nouveau tenant »** (**« Provisionner un tenant »**). Tout est créé en **une seule opération** : le tenant, sa licence, ses modules, ses rôles système et son premier administrateur.

1. **Client** propriétaire.
2. **Identifiant** (`groupe-atlas`) : minuscules, chiffres et tirets. C'est l'identifiant que les utilisateurs saisissent pour se connecter ; **il n'est plus modifiable**.
3. **Langue par défaut**, **fuseau horaire**.
4. **Licence** : offre et nombre maximal d'utilisateurs, dates.
5. **Modules optionnels** : les modules du socle sont toujours actifs ; cochez les dépendances (par exemple la paie requiert les contrats et les congés).
6. **Premier administrateur** : nom et e-mail. Il reçoit un **lien d'activation** par e-mail (ou le lien vous est remis s'il n'y a pas d'envoi configuré).

## 5. Gérer un tenant (fiche tenant)

| Onglet | Ce que vous faites |
|---|---|
| **Vue d'ensemble** | État, dates, utilisateurs, identifiant. **« Suspendre »** (motif obligatoire : plus personne ne peut se connecter, les données sont conservées), **« Réactiver »**, **« Archiver »** (définitif : le tenant passe en lecture seule). |
| **Licences** | **« Nouvelle licence »**, modifier l'offre ou le nombre d'**utilisateurs max.**, **« Révoquer »** (sans licence en cours, aucun nouvel utilisateur ne peut être invité). |
| **Modules** | **« Activer »** / **« Désactiver »** chaque module (les dépendances sont indiquées : « Requiert : … »). Un module désactivé disparaît des menus du client ; ses données sont conservées. |
| **Administrateurs** | **« Inviter un administrateur »**, **« Nouveau lien »** (renvoi), **« Révoquer »** une invitation (un administrateur jamais activé est désactivé). |
| **Identité visuelle** | Logo et couleur principale du client (le client peut aussi les gérer lui-même). |
| **Messagerie** | État du serveur d'envoi propre au client : serveur, adresse d'expédition, dernier test, actif ou non. **Lecture seule** : le réglage appartient à l'administrateur du client (son mot de passe est chiffré par la clé du client, que la plateforme ne détient pas). |

> Vous n'avez **aucun accès aux données RH** des clients : la console gère les espaces, pas leur contenu.

## 6. Paramètres globaux

**Paramètres globaux** : valeurs par défaut appliquées aux **nouveaux** tenants et aux invitations — langue, fuseau, devise, longueur minimale des mots de passe, nombre d'échecs avant verrouillage, double authentification pour tous, validité des invitations (heures). Chaque client peut ensuite durcir sa propre politique.

## 7. Journal d'administration

Toutes les actions réalisées sur la plateforme (qui, quoi, quand, adresse IP, résultat). Le journal **ne peut être ni modifié ni supprimé** ; il est scellé par blocs chaînés toutes les 5 minutes. **« Vérifier l'intégrité »** recalcule chaque empreinte : *Intègre* ou *Anomalies détectées*.

## 8. Dépannage des comptes SuperAdmin (ligne de commande)

Les comptes de la console se gèrent sur le serveur, jamais depuis un écran (un SuperAdmin bloqué ne pourrait pas se débloquer lui-même). Depuis le dossier du projet (poste de l'éditeur ou serveur) :

| Besoin | Commande |
|---|---|
| Créer un compte | `pnpm --filter @ghr/api platform:user -- create --email a@b.ma --name "Nom" [--role SUPPORT]` |
| Mot de passe perdu ou compte verrouillé | `pnpm --filter @ghr/api platform:user -- reset-password --email a@b.ma` |
| Téléphone d'authentification perdu (et codes de secours) | `pnpm --filter @ghr/api platform:user -- reset-mfa --email a@b.ma` |

Sur une installation réalisée avec l'assistant, utilisez l'onglet **Comptes SuperAdmin** de l'assistant (voir [Exploitation](12-exploitation.md)).

- Le **mot de passe temporaire** s'affiche **une seule fois** dans le terminal : il doit être changé à la première connexion.
- `reset-password` déverrouille le compte et ferme ses sessions ; la double authentification est **conservée**.
- `reset-mfa` impose un nouvel enrôlement à la prochaine connexion.
- Chaque opération est inscrite au journal d'administration.

## 9. Rôle Support

Le rôle **Support** consulte la console (tableau de bord, clients, tenants, journal) pour assister les clients. Toutes les opérations qui modifient quelque chose (création, suspension, archivage, licences, modules, invitations, paramètres globaux) sont réservées au **SuperAdmin**.
