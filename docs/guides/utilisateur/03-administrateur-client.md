# Guide de l'administrateur client

> Public : le rôle **Administrateur client** (rubrique *Administration* du menu), qui paramètre l'espace de son organisation.
> L'administrateur client détient aussi tous les droits RH, paie, formation… : pour ces métiers, voir les guides correspondants.
> Retour au [sommaire](README.md).

---

## 1. Premières actions (ordre conseillé)

1. Activer son compte avec le lien reçu du SuperAdmin, puis activer la **double authentification** ([Premiers pas](01-premiers-pas.md)).
2. **Politique de sécurité** (§ 5) : longueur des mots de passe, verrouillage, double authentification exigée.
3. **Identité visuelle** (§ 9) : logo et couleur.
4. **Sociétés** et **Organisation** ([Ressources humaines § 2](04-ressources-humaines.md#2-sociétés-et-organisation)).
5. **Workflows** (§ 6) : au moins « Demande de congé » et « Attribution de rôle ».
6. **Utilisateurs** (§ 2) et **attribution des rôles** (§ 3).
7. **Notifications** (§ 10) : textes, relances.

## 2. Utilisateurs

Menu **Utilisateurs** : liste, recherche, statut (invité, actif, verrouillé, désactivé).

| Action | Comment | Effet |
|---|---|---|
| Inviter | **« Inviter »** : nom, e-mail, langue | Un lien d'activation à usage unique est envoyé par e-mail (ou affiché si l'envoi n'est pas configuré). |
| Renvoyer / annuler une invitation | Fiche → nouveau lien / **« Révoquer l'invitation »** | Le lien précédent ne fonctionne plus. |
| Lien de réinitialisation | Fiche → **« Lien de réinitialisation du mot de passe »** → **« Émettre le lien »** | Lien à usage unique (24 h) ; la double authentification est conservée ; toutes les sessions sont fermées à l'usage. |
| Mot de passe provisoire | Fiche → **« Mot de passe provisoire »** : généré (recommandé) ou saisi | Affiché **une seule fois**, valable 72 h, à remettre en main propre ; l'utilisateur choisit le sien à la connexion suivante. |
| Déverrouiller | **« Déverrouiller »** | Après plusieurs échecs de connexion ; vérifiez qu'il s'agit bien de l'utilisateur. |
| Réinitialiser la double authentification | **« Réinitialiser la double authentification »** | Téléphone perdu : nouvel enrôlement à la connexion suivante. |
| Fermer les sessions | Bouton correspondant | Déconnexion immédiate de tous ses appareils. |
| Désactiver / réactiver | Bouton correspondant | Un compte désactivé ne peut plus se connecter ; rien n'est supprimé. |
| Rattacher à un dossier collaborateur | Fiche collaborateur → compte utilisateur | Donne automatiquement le rôle **Collaborateur** limité à lui-même (libre-service). |

> Ces actions sensibles demandent une **confirmation d'identité** récente. Vous ne pouvez pas réinitialiser votre propre compte ni un compte plus puissant que le vôtre.

## 3. Attribution des rôles

Fiche utilisateur → **« Rôles attribués »** → **« Attribuer un rôle »** :

1. **Rôle** : vous ne pouvez attribuer qu'un rôle dont vous détenez vous-même toutes les permissions.
2. **Périmètre** : *Tout l'espace*, ou *Limité* (pays, sociétés, établissements, unités et sous-unités, équipe directe, équipe complète, soi-même). Le périmètre filtre toutes les données de la personne.
3. **Dates** : *À partir du* et, facultatif, *Jusqu'au (exclu)*.
4. Un **rôle privilégié** (administrateur, RH, paie, auditeur…) suit le circuit **« Attribution de rôle »** s'il est actif : l'attribution est *En attente de validation* et n'accorde **aucun droit** avant son approbation par une autre personne.

Retirer un rôle : **« Retirer ce rôle ? »** depuis la même carte.

## 4. Rôles et permissions

Menu **Rôles et permissions** :

- Les **rôles système** (Administrateur client, Direction RH, Gestionnaire RH, Responsable paie, Gestionnaire paie, Responsable formation, Recruteur, Manager, Collaborateur, Auditeur) sont **en lecture seule**.
- Pour un besoin particulier, **dupliquez** un rôle système puis ajustez la **matrice de permissions** (une ligne par permission, regroupées par module). Cochez **« Rôle privilégié »** si le rôle donne accès à des données sensibles : la politique de sécurité peut alors exiger la double authentification.
- Un rôle personnalisé peut être modifié ou supprimé tant que ses usages le permettent ; les changements s'appliquent aux personnes qui le détiennent.

## 5. Politique de sécurité

Menu **Sécurité** (**« Politique de sécurité »**, appliquée à tous les utilisateurs de l'espace) :

| Réglage | Conseil |
|---|---|
| Longueur minimale | 12 caractères ou plus. |
| Anciens mots de passe interdits | 5. |
| Échecs avant verrouillage / durée du verrouillage | 5 échecs, 15 minutes. |
| Déconnexion après inactivité | 30 minutes. |
| Durée maximale d'une session | 12 heures. |
| Exiger la double authentification pour les rôles privilégiés | **Recommandé**. |
| Exiger la double authentification pour tous | Possible si vous l'avez activée sur votre propre compte. |

## 6. Workflows (circuits de validation)

Menu **Workflows** : un circuit par **objet traité** :

| Objet | Déclenché par |
|---|---|
| Attribution de rôle | attribution d'un rôle privilégié |
| Mouvement de collaborateur | mutation, promotion, changement de manager |
| Demande de congé / Annulation d'une absence validée | collaborateur |
| Demande de formation | collaborateur, manager, RH |
| Ouverture de poste | manager, RH |
| Proposition d'embauche | recruteur |

**Concevoir un circuit** (concepteur visuel) :
1. Ajoutez les étapes : **Début**, **Approbation**, **Condition**, **Branches parallèles**, **Jonction**, **Fin**.
2. Pour une **Approbation**, choisissez les validateurs : un **Rôle**, un **Utilisateur**, le **Manager du collaborateur** ou le **Manager du demandeur** (niveau **N+1** ou **N+2**) ; et la règle : *Un seul validateur suffit* ou *Tous les validateurs doivent approuver*.
3. Une **Condition** oriente selon une expression (ex. nombre de jours, montant, rôle privilégié) vers *Vrai* / *Faux*.
4. Reliez chaque sortie (*Approuvé*, *Refusé*) à l'étape suivante : les anomalies sont signalées (sortie non reliée, reliée deux fois…).
5. **« Simuler »** : déroulez le circuit avec des décisions fictives.
6. **« Publier »** : la version devient immuable et s'applique aux **nouvelles** demandes (les demandes en cours gardent leur version). Pour modifier ensuite : **« Créer une nouvelle version »**.

> Sans circuit actif, certaines demandes sont refusées avec un message clair (ouverture de poste, proposition d'embauche, formation hors saisie RH) : rien n'est approuvé implicitement.

L'onglet de suivi liste les demandes en cours et **en erreur** (par exemple validateur introuvable).

## 7. Paramétrage (module Builder)

Menu **Paramétrage**, trois onglets :

- **Champs** : champs personnalisés du dossier collaborateur — *Texte*, *Nombre*, *Date*, *Oui / non*, *Liste à choix unique*, *Liste à choix multiples*, *Calculé* (formule sur d'autres champs) — avec leur **sensibilité** : *C0 — publique*, *C1 — interne*, *C2 — confidentiel* (droit spécifique pour le voir). Le type n'est plus modifiable après création.
- **Formulaire** : mise en page de la carte **« Informations complémentaires »** de la fiche : sections, ordre, sections affichées sous condition. Chaque publication est versionnée.
- **Menu** : réordonner les entrées, créer des groupes, ajouter des **liens externes** (HTTPS uniquement, nouvel onglet). Le menu **n'accorde aucun accès** : chacun ne voit que les entrées que ses droits autorisent. **« Revenir au menu standard »** annule la personnalisation.

## 8. Journal d'audit

Menu **Journal d'audit** : toutes les actions de l'espace (connexions, attributions, consultations de données confidentielles, téléchargements, imports, paie…), filtrables par période, utilisateur, action. Le journal est scellé ; **« Vérifier l'intégrité »** confirme qu'aucune ligne n'a été modifiée.

## 9. Identité visuelle

Menu **Identité visuelle** : **logo** (PNG ou JPEG, ré-encodé) et **couleur principale** (boutons, élément actif du menu, liens, page de connexion, page carrière, en-tête des attestations). Le contraste est contrôlé automatiquement.

## 10. Notifications

Menu **Notifications**, quatre onglets :

- **Textes** : objet et texte de chaque notification (20 événements), par langue ; variables insérées d'un clic ; passage conditionnel `{{#commentaire}}…{{/commentaire}}` ; aperçu de l'e-mail ; retour au texte standard. Aucune donnée confidentielle n'est proposée comme variable.
- **Relances** : première relance après N jours sans décision, puis tous les M jours, au plus K fois (0 = aucune relance).
- **Serveur d'envoi** : vos e-mails partent par le serveur SMTP de votre organisation (Microsoft 365, Google Workspace, votre hébergeur…) et avec votre adresse, au lieu du serveur de l'installation (voir ci-dessous).
- **Journal des envois** : destinataire, notification, statut (en attente, envoyé, échec, annulé), cause d'un échec — sans le contenu.

### Utiliser votre propre serveur d'envoi

1. Onglet **Serveur d'envoi** : saisissez le **serveur SMTP** (nom seul, sans « smtp:// »), le **port** (587 ou 25 et 2525 : STARTTLS ; 465 : TLS direct), l'**identifiant** et le **mot de passe** du compte d'envoi, l'**adresse d'expédition** (le serveur doit l'autoriser), et, si vous le souhaitez, le **nom d'expéditeur** (vide : le nom de votre espace) et l'**adresse de réponse**. **« Enregistrer »** (votre mot de passe vous est redemandé : action sensible).
2. **« Envoyer un e-mail de test »** : un e-mail part vers **votre** adresse par ce serveur. En cas d'échec, la cause s'affiche (serveur introuvable, connexion refusée, chiffrement impossible, identifiant refusé, adresse d'expédition refusée…).
3. Après un test réussi : **« Activer »**. Tous les e-mails de votre espace (validations, invitations, réinitialisations de mot de passe, candidats) partent alors par ce serveur.

À savoir :

- La connexion est **toujours chiffrée** et le certificat du serveur vérifié ; un serveur sans chiffrement est refusé.
- Le mot de passe est **chiffré** avec la clé de votre espace ; il n'est jamais réaffiché (laissez le champ vide pour le conserver).
- **Toute modification désactive** le serveur jusqu'au prochain test réussi, de même qu'un test en échec : en attendant, les e-mails repartent par le serveur de l'installation (s'il n'y en a pas, ils ne partent pas et les liens d'invitation vous sont remis).
- **« Revenir au serveur de l'installation »** désactive sans effacer ; **« Supprimer les réglages »** efface tout, mot de passe compris.
- Chaque réglage, test et activation est inscrit au journal d'audit.

## 11. Délégations

**Mon compte → Délégations** : en plus de vos propres délégations, vous pouvez créer ou retirer celles d'autres valideurs (absence imprévue). Le délégataire ne décide jamais d'une demande qui le concerne.
