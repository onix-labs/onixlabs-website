---
title: "Governing Business Networks with BNMS"
description: "A practical guide to the ONIXLabs Corda BNMS for Corda 4: networks, memberships, attestations, relationships, revocation locks and rules that contracts read at run time."
category: corda
order: 6
path: /Documentation/Corda/Governing-Business-Networks-With-BNMS
advert: corda-bnms
published: 2022-10-31
---

In this article we're going to build a business network with the ONIXLabs Corda Business Network Management System (BNMS). We'll define a network, let organisations join it, decide who vouches for whom, agree relationships between members, protect those relationships from being torn down by one party, and finally let a contract read the network's rules while it runs.

BNMS is built on the ONIXLabs Corda Identity Framework: memberships carry claims, and trust comes from attestations. If those terms are new to you, read [Using the Corda Identity Framework](/Documentation/Corda/Using-The-Identity-Framework) first, because everything here builds on it.

## Why Business Networks Need Managing

Corda has no global broadcast. A node shares a fact only with the parties a transaction concerns, which is exactly why organisations trust it with their data. But it leaves a question open: who is allowed to be here? The network map tells you which nodes exist. It doesn't tell you which of them belong to *your* trade network, what each is allowed to do there, or who decided.

Most CorDapps answer that question with something of their own, such as a configuration file of trusted names, a membership table, or a hard-coded operator. Each answer works, and none of them works with any other, so a node that belongs to two networks ends up with two incompatible ideas of membership. BNMS gives that question one answer, as states on the ledger: a **membership** says a node belongs to a network, an **attestation** says someone accepts that, and a **relationship** records what a group of members have agreed to.

This article covers BNMS 2.0, which is currently a release candidate. It's built on Corda Core and the Identity Framework 4.0.3, and targets Corda 4.9 (platform version 11).

## The Scenario

Our examples follow the Northwind Trade Network, where:

- **Acme** sells goods and wants to join the network.
- **Globex** buys goods, and is already a member.
- In some examples, an **operator** governs the network. In others, there's no operator, and the members govern themselves.

## Getting Started

BNMS is published to GitHub Packages, like the libraries it builds on, so add its repository alongside theirs, using the same `read:packages` credentials:

```groovy
repositories {
    maven {
        url = uri("https://maven.pkg.github.com/onix-labs/onixlabs-corda-bnms")
        credentials {
            username = findProperty("gpr.user")
            password = findProperty("gpr.key")
        }
    }
}
```

The modules follow the same split as the libraries beneath them. Your contract module depends on the BNMS contracts, your workflow module on its workflows, and a client application on its integration module, each alongside the matching Corda Core and Identity Framework modules:

```groovy
dependencies {
    cordapp "io.onixlabs:onixlabs-corda-bnms-contract:2.0.0-rc16"
    cordapp "io.onixlabs:onixlabs-corda-bnms-workflow:2.0.0-rc16"
}
```

As with the Identity Framework, install the BNMS contract and workflow JARs on every node that takes part in the network.

## Networks

A business network is a value, not a state. It has a name, and optionally an operator:

```kotlin
val network = Network("Northwind Trade Network")
val governedNetwork = Network("Northwind Trade Network", operator = operator)
```

Those are two *different* networks. A network's identity is its name and its operator together, and every membership, relationship and attestation records the network it belongs to, so a state from one can't be mistaken for a state from the other. Names are compared without regard to case, so "Northwind Trade Network" and "NORTHWIND TRADE NETWORK" are the same network.

The operator is the most important decision you'll make, because it decides how trust works:

- In a **centralised** network, the operator takes part in every membership and is the only party that can attest to one. Members trust the network because they trust the operator, and the operator sees every member.
- In a **decentralised** network, there's no operator. Members attest to one another, and a membership is only valid for the members who have attested to it. No single party sees the whole network, and no single party controls it.

We'll come back to how to choose between them at the end.

## Roles, Permissions and Settings

Memberships and relationships both carry a `Configuration`: a set of settings that describe what a party may do. A setting is a claim, a property and a value, and two kinds of setting have names of their own: a `Role` says what a party *is*, and a `Permission` says what it may *do*.

```kotlin
val configuration = Configuration()
    .addRoles(Role("Seller"))
    .addPermissions(Permission("IssueInvoice"))
    .addSettings(Setting("MaximumTradeValue", BigDecimal("250000")))
```

A configuration is immutable: each function returns a new one. Roles and permissions are compared without regard to case, so `hasRole("seller")` finds `Role("Seller")`.

Memberships and relationships also have a `configure` function, which takes a small builder and returns an updated copy. It's usually the more readable option:

```kotlin
val configuredMembership = membership.configure {
    addRoles("Seller")
    addPermissions("IssueInvoice")
    addSetting("MaximumTradeValue", BigDecimal("250000"))
}
```

What the roles, permissions and settings *mean* is up to you. BNMS stores them, versions them and lets you query them. Your flows and contracts decide what follows from them.

## Membership

A membership is a node's statement that it belongs to a network, together with its identity and its configuration there. A node holds one membership for each network it belongs to.

### Joining a Network

Acme joins by issuing its own membership, from a flow on its node:

```kotlin
val membership = Membership(
    network = network,
    holder = ourIdentity,
    identity = setOf(Claim("legalEntityIdentifier", "ACME00EXAMPLE0000054"))
).configure {
    addRoles("Seller")
    addPermissions("IssueInvoice")
}

subFlow(IssueMembershipFlow.Initiator(membership))
```

Issuing a membership is a *request* to join, not admission. Anyone can issue a membership for any network, and that's deliberate: nothing about the membership itself is trusted until someone attests to it. The flow also refuses to issue a membership that's identical to one already in the vault.

The membership's participants are its holder and, when there is one, the network's operator. In a centralised network, the operator receives every membership as it's issued, and either the holder or the operator can sign for it. That lets an operator issue a membership on a member's behalf.

### Identity

A membership's `identity` is a set of claims from the Identity Framework, which means it can hold anything a claim can: plain values, as above, or pointers to claims held elsewhere. Think carefully about which.

A membership attestation, as we'll see in a moment, carries the membership it attests in its transaction, so anyone who receives the attestation receives the membership too, and every claim in its identity. Put values in the identity when every member is entitled to see them. Where they aren't, hold the claim separately, have it attested on its own, and put a claim pointer in the membership instead: a pointer identifies the claim without revealing its value, and only a node that has seen the claim can resolve it.

### Attesting a Membership

A membership becomes trustworthy when someone attests to it, and the network's operator decides who that can be. The contract enforces the rules:

- In a **centralised** network, only the operator can attest to a membership, and the operator is the only member that can attest to its own.
- In a **decentralised** network, any member can attest to another's membership, but no member can attest to its own.

In a decentralised network, Globex attests to Acme's membership once it's satisfied with it:

```kotlin
val membership = serviceHub.vaultServiceFor<Membership>().single {
    membershipHolder(acme)
    membershipNetworkHash(network.hash)
}

val attestation = membership.accept(ourIdentity)
subFlow(IssueMembershipAttestationFlow.Initiator(attestation))
```

Filtering by the network's hash, rather than its name, matters: the hash covers the operator too, so it finds Acme's membership of exactly this network. `reject` records a rejection instead, and an attestor can hold only one attestation for each member of each network; to change its mind, it amends the attestation rather than issuing another.

A membership attestation always points to one specific version of the membership. Unlike the Identity Framework's general-purpose attestations, there's no linear option. That's the right choice for membership: an attestation to Acme as a seller shouldn't quietly become an attestation to Acme as something else.

The attestation's transaction also includes the membership as a reference state, and the contract checks that the attestation points to it, belongs to the same network and names the same holder. So an attestation can't point to a membership its attestor has never seen.

### Exchanging Memberships

In a centralised network, the operator already has every membership. In a decentralised one, Globex can only attest to Acme's membership once Acme has shared it. You can publish a membership to named parties with `PublishMembershipFlow.Initiator`, but when two members are getting to know each other, `SynchronizeMembershipFlow` does both halves at once:

```kotlin
val ourMembership = serviceHub.vaultServiceFor<Membership>().single {
    membershipHolder(ourIdentity)
    membershipNetworkHash(network.hash)
}

val theirs = subFlow(SynchronizeMembershipFlow.Initiator(ourMembership, globex))
```

Acme sends Globex its membership and the attestations to it, and receives Globex's membership and attestations in return. If Globex isn't a member of the network, nothing is exchanged and the flow returns `null`. In a decentralised network, the attestations matter as much as the membership: they tell Globex who else already trusts Acme, which may be what convinces Globex to attest too.

### Changing and Leaving

Memberships are linear states. To change Acme's configuration, create the next version from the current one and amend it:

```kotlin
val amendedMembership = membership.getNextOutput().configure {
    addPermissions("IssueCreditNote")
}

subFlow(AmendMembershipFlow.Initiator(membership, amendedMembership, observers = setOf(globex)))
```

`getNextOutput` links the new version to the one it replaces, and the contract won't let an amendment change the network, the holder or the linear ID.

An amendment has a consequence that's easy to miss. Every attestation points to a specific version, so once Acme's membership changes, every attestation to it points to a version that's been consumed. Acme has granted itself a new permission, and nobody has agreed to that yet. Each attestor has to look at the new version and decide again:

```kotlin
val attestation = serviceHub.vaultServiceFor<MembershipAttestation>().single {
    membershipAttestationAttestor(ourIdentity)
    membershipAttestationHolder(acme)
    membershipAttestationNetworkHash(network.hash)
}

val amendedAttestation = attestation.accept(latestMembership)
subFlow(AmendMembershipAttestationFlow.Initiator(attestation, amendedAttestation))
```

That's why the amendment above named Globex as an observer: an attestor can only re-attest to a version it has seen. This is the protection working as intended. A member can change what it claims about itself at any time, but the network's trust doesn't follow until the network agrees.

Leaving is a revocation: `RevokeMembershipFlow.Initiator(membership)` consumes the membership. The holder can revoke it, and so can the operator, which is how a centralised network removes a member. Attestations to a revoked membership point to a consumed state, so they no longer vouch for anything, and attestors can tidy them up with `RevokeMembershipAttestationFlow.Initiator`.

## Relationships

Membership says who belongs to a network. A relationship says what a group of members have agreed between themselves: who's the buyer and who's the seller, what each may do, and the limits they've agreed. A relationship holds a configuration for each member, and every member is a participant.

### Agreeing a Relationship

Acme proposes a trading relationship with Globex:

```kotlin
val relationship = Relationship(network, mapOf(ourIdentity to Configuration(), globex to Configuration()))
    .configure(ourIdentity) {
        addRoles("Seller")
        addPermissions("Sell")
        addSetting("MaximumTradeValue", BigDecimal("250000"))
    }
    .configure(globex) {
        addRoles("Buyer")
    }

subFlow(IssueRelationshipFlow.Initiator(relationship, checkMembership = true))
```

Unlike a membership, a relationship is an agreement, so every member signs it, and the same goes for amending or revoking it. A relationship can only change if every member agrees.

The `checkMembership` option is what connects relationships to the network. With it, the initiator and every counterparty check, before signing, that they hold the membership of every other member of the relationship, and that they've issued an attestation to it. A node that hasn't attested to a member's membership won't sign a relationship with that member. The check looks for attestations issued by the node doing the checking, so it's designed for decentralised networks; in a centralised network, members can't attest to one another, so it would always fail. There, the operator's attestations are what you check, from your own flows.

### Revocation Locks

Because every member must sign a revocation, one member can't revoke a relationship alone. But a member might sign a revocation it didn't intend to, perhaps because its own automation approved it. BNMS guards against that with **revocation locks**.

When a relationship is issued, each member receives a revocation lock in the same transaction; the contract won't issue a relationship without one for every member. When a member is asked to sign a revocation, it checks for its own lock, and refuses while the lock is in place. So before a relationship can be revoked, every other member has to unlock deliberately, as a separate step:

```kotlin
val lock = serviceHub.vaultServiceFor<RevocationLock<*>>().single {
    revocationLockOwner(ourIdentity)
    revocationLockPointerStateLinearId(relationship.state.data.linearId.id)
}

subFlow(UnlockRevocationLockFlow(lock))
```

Once they have, any member can start the revocation:

```kotlin
subFlow(RevokeRelationshipFlow.Initiator(relationship))
```

A lock points to the relationship by its linear ID, so it survives amendments, and a member that changes its mind can lock again with `LockRevocationLockFlow`. Two details are worth knowing. The member who starts a revocation isn't asked about its own lock, since starting the revocation is its decision. And the revocation doesn't consume that member's lock, so it should unlock it afterwards, to keep its vault tidy.

### Attesting a Relationship

Members can also attest to a relationship, to record that they accept its current terms. Only members of the relationship can attest to it, and as with memberships, the attestation points to one specific version:

```kotlin
val attestation = relationship.accept(ourIdentity)
subFlow(IssueRelationshipAttestationFlow.Initiator(attestation))
```

When the relationship is amended, those attestations point to a consumed version, and members re-attest to the terms they now hold. This gives you a record of who accepted which terms, and when, alongside the signatures that changed them.

## Rules That Live Outside the Contract

Here's where relationships earn their place. A contract's rules are fixed when it's written, and changing them means upgrading the contract on every node. But many rules aren't really the contract's: who may sell, up to what value, under which terms. They belong to the people trading, and they change.

A contract can read those rules from a relationship included in its transaction as a reference state:

```kotlin
class TradeContract : Contract {

    override fun verify(tx: LedgerTransaction) = requireThat {
        val trade = tx.outputsOfType<Trade>().single()
        val relationship = tx.referenceInputsOfType<Relationship>().single()
        val seller = relationship.members[trade.seller]
        val limit = seller?.getSettingByTypeOrNull<Setting<BigDecimal>>("MaximumTradeValue")

        "The relationship must belong to the trade's network." using (relationship.network == trade.network)
        "The seller must be a member of the relationship." using (seller != null)
        "The seller must have permission to sell." using (seller?.hasPermission("Sell") == true)
        "The trade must not exceed the seller's limit." using (limit != null && trade.value <= limit.value)
    }
}
```

The contract's logic is fixed and deterministic, but what it enforces is configured by the members. When Acme and Globex agree a higher limit, they amend the relationship, and the next trade follows the new rule without anyone upgrading a contract.

Two properties of reference states make this safe. The notary checks that a reference state hasn't been consumed, so a trade can't be verified against an old version of the relationship: once the limit is amended, the old limit is gone. And every party to the trade receives the relationship with the transaction, so each can see exactly which terms the trade was verified against.

## Choosing a Governance Model

Neither model is better. They suit different networks.

Choose a **centralised** network when there's already an organisation that members accept as an authority: a consortium, a market infrastructure provider, a regulator. Admission is simple, since one attestation from the operator is enough, and the operator can remove a member. The price is that the operator sees every membership and has to be trusted with them.

Choose a **decentralised** network when no such authority exists, or when members won't accept one. Nobody sees the whole network, nobody can exclude a member from everyone else's view, and trust is built pair by pair. The price is effort: memberships have to be exchanged and attested between each pair of members who want to work together, and re-attested whenever they change.

Remember that a network's operator is part of its identity. You can't convert a network from one model to the other by adding or removing an operator; you'd be creating a new network, and every member would have to join it. Decide early.

## From a Client Application

As with the Identity Framework, the integration module wraps the flows in services for client applications: `MembershipService`, `MembershipAttestationService`, `RelationshipService`, `RelationshipAttestationService` and `RevocationLockService`. Each is created from a `CordaRPCOps` connection, offers issue, amend and revoke operations (or lock and unlock), and has overloads that take a client ID, so a client can reconnect to a flow after a dropped connection. The query DSL extensions, such as `membershipHolder`, `membershipAttestationStatus` and `relationshipNetworkHash`, work over RPC through Corda Core's `vaultServiceFor` as well as inside flows.

## Summary

The ONIXLabs Corda BNMS turns business network governance into states on the ledger. A **network** is a name and, optionally, an operator, and that choice decides how trust works. A **membership** is a node's request to belong, carrying its identity and configuration, and it's trusted only once it's **attested**: by the operator in a centralised network, or by each member in a decentralised one. A **relationship** records an agreement between members that only all of them can change, protected by **revocation locks**, and its configuration can be read by contracts at run time, so the rules of a trade can change without changing the contract.

Throughout, the same principle holds. A party can say anything it likes about itself, but nothing it says is trusted until someone else has looked at it and agreed. And whenever it changes what it says, the agreement has to be given again.
