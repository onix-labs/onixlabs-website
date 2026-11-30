---
title: "Using the Corda Identity Framework"
description: "A practical guide to the ONIXLabs Corda Identity Framework for Corda 4: issuing claims, attesting to them, pointing at them and scoping them to accounts."
category: corda
order: 5
path: /Documentation/Corda/Using-The-Identity-Framework
advert: corda-identity-framework
published: 2022-10-17
---

In this article we're going to put the ONIXLabs Corda Identity Framework to work. We'll issue claims, define a claim type of our own, ask a third party to attest to it, let a counterparty rely on that attestation without seeing the claim, and finally scope claims to accounts. Along the way we'll look at the decisions the framework leaves to you, and how to make them well.

If you haven't met the framework before, the [Introduction to the ONIXLabs Corda Libraries](/Documentation/Corda/Introduction-To-The-Corda-Libraries) explains where it fits and the problems it solves. This article is the hands-on companion to it.

## The Scenario

Every example in this article follows the same story, with three organisations on a Corda network:

- **Acme** is a company that wants to trade on the network.
- **A KYC provider** checks the identities of organisations on behalf of others.
- **A bank** wants to do business with Acme, but only once Acme's identity has been checked by a provider it trusts.

Without a shared identity model, the bank asks Acme for its documents, checks them itself, and keeps a copy; and so does every other bank Acme deals with. With the Identity Framework, Acme states the facts about itself once, as claims; the KYC provider checks them once, and records its verdict as an attestation; and the bank relies on that attestation, without ever holding a copy of what was checked.

## Getting Started

The framework is published as three modules, following the same split as Corda Core: a contract module, a workflow module and an integration module for client applications. Each depends on its counterpart in Corda Core. Version 4.0.3 of both libraries targets Corda 4.9 (platform version 11).

Both libraries are published to GitHub Packages, which requires a GitHub token with the `read:packages` scope, even for public packages. Add both repositories to your build:

```groovy
repositories {
    maven {
        url = uri("https://maven.pkg.github.com/onix-labs/onixlabs-corda-core")
        credentials {
            username = findProperty("gpr.user")
            password = findProperty("gpr.key")
        }
    }
    maven {
        url = uri("https://maven.pkg.github.com/onix-labs/onixlabs-corda-identity-framework")
        credentials {
            username = findProperty("gpr.user")
            password = findProperty("gpr.key")
        }
    }
}
```

Then add the modules that each part of your CorDapp needs. Your contract module depends on the contracts:

```groovy
dependencies {
    cordapp "io.onixlabs:onixlabs-corda-core-contract:4.0.3"
    cordapp "io.onixlabs:onixlabs-corda-identity-framework-contract:4.0.3"
}
```

Your workflow module depends on the workflows:

```groovy
dependencies {
    cordapp "io.onixlabs:onixlabs-corda-core-workflow:4.0.3"
    cordapp "io.onixlabs:onixlabs-corda-identity-framework-workflow:4.0.3"
}
```

And a client application that talks to a node over RPC depends on the integration modules:

```groovy
dependencies {
    implementation "io.onixlabs:onixlabs-corda-core-integration:4.0.3"
    implementation "io.onixlabs:onixlabs-corda-identity-framework-integration:4.0.3"
}
```

The `cordapp` configuration means the libraries aren't bundled into your CorDapp's JARs. They're CorDapps in their own right, so install their contract and workflow JARs on every node that runs yours.

## Claims

A claim is a statement about a subject, expressed as a property and a value: Acme's legal entity identifier is `ACME00EXAMPLE0000054`. The framework models claims as an open type hierarchy, and the type you'll use most is `CordaClaim<T>`, a claim recorded on the ledger as a state.

Every `CordaClaim` has an **issuer**, who makes the statement, and a **holder**, whom it's about. When the two are the same, the claim is *self-issued*: an organisation stating something about itself. When they differ, it's one party's statement about another.

### Issuing a Claim

Acme's first claim is self-issued. Inside a flow on Acme's node, we create the claim and issue it with the framework's own flow:

```kotlin
val claim = CordaClaim(ourIdentity, "legalEntityIdentifier", "ACME00EXAMPLE0000054")
subFlow(IssueClaimFlow.Initiator(claim, observers = setOf(kycProvider)))
```

The constructor that takes a single party makes it both issuer and holder. `IssueClaimFlow.Initiator` builds the transaction, verifies it, signs it and finalises it with the claim's participants, and with any observers you name; here, that's the KYC provider, which will need to see the claim before it can check it. If you don't name a notary, the flow uses the one in your CorDapp's configuration, or the first notary on the network.

A claim about someone else works the same way, with the holder named explicitly:

```kotlin
val claim = CordaClaim(ourIdentity, acme, "creditRating", "A")
subFlow(IssueClaimFlow.Initiator(claim))
```

Only the issuer signs. A claim is the issuer's statement, and the holder receives it because it's a participant, not because it agrees with it. Whether anyone else should believe the statement is a separate question, and that's what attestations are for.

Before it builds anything, the flow checks that the same claim hasn't already been issued. Every claim has a hash, computed from its type, issuer, holder, property, value and the version it replaces, and the flow refuses to issue a claim whose hash is already in the vault.

### Your Own Claim Types

A plain `CordaClaim<String>` will accept any property and any value. That's convenient for experiments, but a legal entity identifier has rules: it's 20 characters long, the last two are check digits, and in our network an organisation may only claim its own. Those rules belong in a contract, and that means a claim type of our own:

```kotlin
@BelongsToContract(LegalEntityIdentifierClaimContract::class)
class LegalEntityIdentifierClaim(
    issuer: AbstractParty,
    holder: AbstractParty,
    value: String,
    property: String = PROPERTY,
    linearId: UniqueIdentifier = UniqueIdentifier(),
    previousStateRef: StateRef? = null
) : CordaClaim<String>(issuer, holder, property, value, linearId, previousStateRef) {

    companion object {
        const val PROPERTY = "legalEntityIdentifier"
    }

    override fun amend(previousStateRef: StateRef, value: String): CordaClaim<String> {
        return LegalEntityIdentifierClaim(issuer, holder, value, property, linearId, previousStateRef)
    }
}
```

Overriding `amend` isn't optional. The framework creates each new version of a claim by calling it, and the version `CordaClaim` provides returns a `CordaClaim`, not your type. Forget the override, and the first amendment fails with an error that says exactly that.

The contract derives from `CordaClaimContract`:

```kotlin
class LegalEntityIdentifierClaimContract : CordaClaimContract() {

    companion object : ContractID {
        private val LEGAL_ENTITY_IDENTIFIER = Regex("[A-Z0-9]{18}[0-9]{2}")
    }

    override fun onVerifyIssue(transaction: LedgerTransaction, signers: Set<PublicKey>) = requireThat {
        val claim = transaction.outputsOfType<LegalEntityIdentifierClaim>().single()

        "On LEI claim issuing, the property must be 'legalEntityIdentifier'." using
                (claim.property == LegalEntityIdentifierClaim.PROPERTY)
        "On LEI claim issuing, the claim must be self-issued." using
                (claim.isSelfIssued)
        "On LEI claim issuing, the value must be a well-formed legal entity identifier." using
                (LEGAL_ENTITY_IDENTIFIER.matches(claim.value))
    }

    override fun onVerifyAmend(transaction: LedgerTransaction, signers: Set<PublicKey>) = requireThat {
        val claim = transaction.outputsOfType<LegalEntityIdentifierClaim>().single()

        "On LEI claim amending, the value must be a well-formed legal entity identifier." using
                (LEGAL_ENTITY_IDENTIFIER.matches(claim.value))
    }
}
```

The important thing about this design is what you *can't* do. `CordaClaimContract.verify` is final: it enforces the base rules for every command (how many claims each command consumes and creates, that the issuer signs, and that an amendment keeps the same issuer, holder, property and linear ID), and only then calls your `onVerifyIssue`, `onVerifyAmend` or `onVerifyRevoke`. You can add rules, but you can't remove one, so every claim type on the network keeps the guarantees of the framework, however it's extended. That's also why we don't check, on amendment, that the property hasn't changed: the base contract already has.

Acme now issues its claim with the new type, and the flow is the same as before:

```kotlin
val claim = LegalEntityIdentifierClaim(ourIdentity, ourIdentity, "ACME00EXAMPLE0000045")
subFlow(IssueClaimFlow.Initiator(claim, observers = setOf(kycProvider)))
```

The same pattern extends attestations and accounts too: `AttestationContract` and `AccountContract` are open in the same way, with the same three hooks.

### Finding Claims

The workflow module adds claim-specific functions to Corda Core's vault query DSL, so you can find claims by what they say rather than by their state references:

```kotlin
val claim = serviceHub.vaultServiceFor<LegalEntityIdentifierClaim>().single {
    claimType()
    claimHolder(acme)
}
```

`claimType()` narrows the query to exactly the claim type you asked for, which matters as soon as one claim type derives from another. Alongside it are `claimIssuer`, `claimHolder`, `claimProperty`, `claimValue`, `claimValueType`, `claimIsSelfIssued`, `claimHash` and `claimPreviousStateRef`, and the standard DSL functions, such as `linearIds` and `stateStatus`, still apply. Values are stored as text, so `claimValue` compares against the value's string form.

### Amending and Revoking Claims

Look back at the claim Acme issued with its new type: it swapped the two check digits when it typed its identifier. The value is well-formed, so the contract accepted it, but it's wrong. Claims are linear states, so correcting one means amending it: consuming the current version and creating the next. The `amend` extension on a claim's `StateAndRef` builds the next version for us, linked to the one it replaces:

```kotlin
val claim = serviceHub.vaultServiceFor<LegalEntityIdentifierClaim>().single {
    claimType()
    claimHolder(ourIdentity)
}

val amendedClaim = claim.amend("ACME00EXAMPLE0000054")
subFlow(AmendClaimFlow.Initiator(claim, amendedClaim, observers = setOf(kycProvider)))
```

Each version of a claim records the state it replaced, which makes its history a single chain. It can't be split into two versions or merged with another claim, and the contract checks that each new version points to the one it consumed.

When a claim stops being true, the issuer revokes it, which consumes it without creating a new version:

```kotlin
subFlow(RevokeClaimFlow.Initiator(claim, observers = setOf(kycProvider)))
```

Notice the observers on both. The KYC provider has a copy of the claim, and a copy that nobody updates goes stale. We'll see why that matters when we come to attestations.

### Sharing Claims

Claims are shared on a need-to-know basis: a claim's participants and the observers named when it changes receive it, and nobody else. To share a claim later, publish it:

```kotlin
subFlow(PublishClaimFlow.Initiator(claim, setOf(bank)))
```

Publishing sends the transaction that created the claim's current version, and the recipient records it. Bear in mind that Corda sends a transaction together with the history it depends on, so the recipient also receives the claim's earlier versions; in our example, the bank would see the mistyped identifier as well as the corrected one. That's rarely a problem for a typo, but it's worth remembering before you publish a claim whose history you'd rather keep to yourself.

## Attestations

A claim only tells you what its issuer says. An attestation tells you that someone else has looked at it, and what they concluded. Formally, an attestation is a state that records that a particular state has been witnessed, and that its attestor either **accepted** or **rejected** it.

Attestations aren't limited to claims. They point to any Corda state, so the same mechanism can record that an invoice was approved, a document was reviewed or a trade was checked.

### Attesting a Claim

The KYC provider has received Acme's claim as an observer. Once it has checked the identifier against the global register, it issues an attestation, from a flow on its own node:

```kotlin
val claim = serviceHub.vaultServiceFor<LegalEntityIdentifierClaim>().single {
    claimType()
    claimHolder(acme)
}

val attestation = claim.createAcceptedStaticAttestation(ourIdentity)
subFlow(IssueAttestationFlow.Initiator(attestation))
```

The attestation's *attestees* are the participants of the attested state, so Acme receives the attestation too. Only the attestor signs. The flow also checks that the attestor has actually witnessed the state it's attesting: you can't attest to a state that isn't in your vault.

### Static or Linear?

An attestation holds a pointer to the state it attests, and the choice of pointer is the most important decision you'll make with attestations.

- A **static pointer** points to one specific version of the state, by its `StateRef`. If the state is amended, the attestation still exists, but it points to a version that's been consumed, and the attestor has to attest the new version before it counts again.
- A **linear pointer** points to a linear state by its linear ID, so it always resolves the latest version. The attestation survives every amendment.

A linear pointer is convenient, and that's the danger. If Acme could amend its identifier and keep its attestation, the attestation would vouch for a value the KYC provider never checked. The framework's own documentation calls this out, and suggests that if you use linear attestations, you derive your own attestation type and decide its validity from something more than the pointer. For identity, static pointers are almost always what you want: an attestation should vouch for exactly what was checked, and nothing that came after it. Both have a `create…` function for accepted, rejected or explicit statuses: `createAcceptedStaticAttestation`, `createRejectedLinearAttestation` and so on.

### Relying on an Attestation

Now the bank. Acme publishes its attestation to the bank, from Acme's node:

```kotlin
val attestation = serviceHub.vaultServiceFor<Attestation<LegalEntityIdentifierClaim>>().single {
    attestationAttestor(kycProvider)
    attestationPointer(claim.ref)
}

subFlow(PublishAttestationFlow.Initiator(attestation, setOf(bank)))
```

On its own node, the bank can now ask a simple question: has a KYC provider it trusts accepted Acme's legal entity identifier?

```kotlin
val isVerified = serviceHub.vaultServiceFor<Attestation<LegalEntityIdentifierClaim>>().any {
    participants(acme)
    attestationAttestor(kycProvider)
    attestationPointerType(LegalEntityIdentifierClaim::class.java)
    attestationStatus(AttestationStatus.ACCEPTED)
}
```

The bank has never seen the claim. The attestation tells it who checked, what kind of state they checked, whose it is and what they concluded, but not the value itself, and if the bank tries to resolve the attestation's pointer it gets `null`, because the claim isn't in its vault. This is privacy through trust: the bank relies on the KYC provider's judgement instead of repeating the check, and Acme's data stays where it is. If the bank does need the value, Acme publishes the claim as well, and then the bank can resolve the pointer and confirm that it's the version that was attested.

Note the `attestationPointerType` filter. The type parameter of `Attestation<T>` disappears when the program runs, so on its own, a query for `Attestation<LegalEntityIdentifierClaim>` would return attestations of any state type. Filter by the pointer's state type whenever the type matters.

### Keeping Attestations Current

Recall that Acme corrected its identifier. The KYC provider was an observer of the amendment, so it knows; its static attestation now points to a consumed claim, and it has to decide whether the new value passes. If it does, the attestor amends its attestation to point to the latest version:

```kotlin
val claim = serviceHub.vaultServiceFor<LegalEntityIdentifierClaim>().single {
    claimType()
    claimHolder(acme)
}

val attestation = serviceHub.vaultServiceFor<Attestation<LegalEntityIdentifierClaim>>().single {
    participants(acme)
    attestationAttestor(ourIdentity)
    attestationPointerType(LegalEntityIdentifierClaim::class.java)
}

val amendedAttestation = attestation.acceptStaticAttestation(claim)
subFlow(AmendAttestationFlow.Initiator(attestation, amendedAttestation, observers = setOf(bank)))
```

If it doesn't pass, `rejectStaticAttestation` records that instead, and if the attestor simply wants to withdraw, `RevokeAttestationFlow.Initiator` consumes the attestation altogether. The contract lets an amendment change the status, the metadata and the version pointed to, but never the attestor, the linear ID or the kind of pointer.

Again, notice the observers. When the bank received the attestation it recorded a copy, and Corda doesn't push later changes to a party just because it once saw a state. Unless the bank is told about the amendment, its vault still shows the old attestation as unconsumed, accepted and current. A verifier's copy is only as current as the last transaction it was sent, so either keep verifiers as observers of every change, or have them ask for a fresh copy before they rely on it.

### Stronger Attestations

The base `AttestationContract` checks who signed, and that each version follows the last. It doesn't check that the attestation points to something real at the moment it's issued; the flow checks that, but contracts are what the whole network enforces. A derived attestation can go further, and require the attested claim as a reference state in the transaction:

```kotlin
@BelongsToContract(LegalEntityIdentifierAttestationContract::class)
class LegalEntityIdentifierAttestation(
    attestor: AbstractParty,
    attestees: Set<AbstractParty>,
    pointer: AttestationPointer<LegalEntityIdentifierClaim>,
    status: AttestationStatus,
    metadata: Map<String, String> = emptyMap(),
    linearId: UniqueIdentifier = UniqueIdentifier(),
    previousStateRef: StateRef? = null
) : Attestation<LegalEntityIdentifierClaim>(attestor, attestees, pointer, status, metadata, linearId, previousStateRef) {

    override fun amend(
        previousStateRef: StateRef,
        status: AttestationStatus,
        pointer: AttestationPointer<LegalEntityIdentifierClaim>,
        metadata: Map<String, String>
    ) = LegalEntityIdentifierAttestation(attestor, attestees, pointer, status, metadata, linearId, previousStateRef)
}

class LegalEntityIdentifierAttestationContract : AttestationContract() {

    companion object : ContractID

    override fun onVerifyIssue(transaction: LedgerTransaction, signers: Set<PublicKey>) = requireThat {
        val attestation = transaction.outputsOfType<LegalEntityIdentifierAttestation>().single()
        val claims = transaction.referenceInputRefsOfType<LegalEntityIdentifierClaim>()

        "On LEI attestation issuing, only one LEI claim must be referenced." using
                (claims.size == 1)
        "On LEI attestation issuing, the attestation must point to the referenced claim." using
                (attestation.pointer.isPointingTo(claims.single()))
    }
}
```

The framework's `IssueAttestationFlow` doesn't add reference states, so a contract like this needs a flow of your own. Corda Core and the framework make that short:

```kotlin
val transaction = buildTransaction(notary) {
    addIssuedAttestation(attestation)
    addReferenceState(claim.referenced())
}
```

This makes the attestation stronger, but think about what it costs. A reference state travels with the transaction that uses it, so anyone you later publish the attestation to receives the claim too. In our scenario, that would hand the bank the very data the attestation was meant to spare it. Use a referencing attestation where every verifier is entitled to see the claim; where privacy is the point, keep the default, and let the attestor's signature carry the trust.

## Claim Pointers

Sometimes you want to refer to a claim without repeating it. Claim pointers are claims themselves, whose value identifies another claim rather than stating a fact:

```kotlin
val linearPointer = claim.toLinearPointer()
val staticPointer = claim.toStaticPointer()
```

They follow the same rule as attestation pointers: a `LinearClaimPointer` resolves the latest version of the claim, and a `StaticClaimPointer` resolves one specific version. A pointer carries the claim's issuer, holder and property, and the identifier needed to find it, but not its value, so a state can hold a pointer to Acme's identifier and be shared with parties who will never see the identifier itself.

A pointer resolves through a `ServiceHub`, `CordaRPCOps` or, inside a contract, a `LedgerTransaction`:

```kotlin
val resolvedClaim = pointer.resolve(serviceHub)
```

The result is `null` if your node hasn't witnessed the claim, which is the privacy guarantee working as intended, not an error. Resolution also checks that the claim it finds has the type and value type the pointer was created from, and fails if it doesn't, so a pointer can't quietly resolve to a different kind of claim. For more on pointers as a pattern, and on why they shouldn't be resolved as reference states by default, see [Relational Data & Pointers](/Documentation/Corda/Relational-Data-And-Pointers).

## Accounts

So far every claim has belonged to a node. Often a node acts for more than one party: a bank's node holds the data of many customers, and a company's node serves several departments. Accounts let a node partition its states, so claims can be issued to, held by and queried for an account rather than the node as a whole.

An `Account` is a state owned by a node, with a set of claims describing it:

```kotlin
val account = Account(ourIdentity, setOf(Claim("name", "Treasury")))
subFlow(IssueAccountFlow.Initiator(account))
```

Its `AccountParty` is what takes part in claims. It's an `AbstractParty`, so it can be a claim's issuer or holder like any other party:

```kotlin
val treasury = account.toAccountParty()
val claim = CordaClaim(treasury, "approvalLimit", 250000)
subFlow(IssueClaimFlow.Initiator(claim))
```

Before a node issues a claim involving an account, the flow checks that the account exists in its vault. To issue a claim to an account on another node, that node must first publish the account to you with `PublishAccountFlow.Initiator`. Once it has, the query DSL finds claims by account as easily as by party:

```kotlin
val treasuryClaims = serviceHub.vaultServiceFor<CordaClaim<*>>().filter {
    claimHolderAccount(account)
}.toList()
```

Two things are worth knowing before you design around accounts. First, an account partitions data, not authority. An `AccountParty` signs with its owner's key, so every account on a node is signed for by that node, and Corda's sessions resolve it to its owner. If each tenant needs keys of its own, accounts of this kind aren't the tool. Second, an account party has a string form, its linear ID and owner joined by an `@`, which is convenient for APIs and configuration; the `resolveParty` extensions on `ServiceHub` and `CordaRPCOps` turn either form back into a party.

## From a Client Application

Everything we've done from flows is also available over RPC. The integration module wraps the flows in three services, `ClaimService`, `AttestationService` and `AccountService`, each created from a `CordaRPCOps` connection:

```kotlin
val claimService = ClaimService(rpc)

val transaction = claimService.issueClaim(
    property = "legalEntityIdentifier",
    value = "ACME00EXAMPLE0000054",
    observers = setOf(kycProvider)
).returnValue.getOrThrow()
```

Each operation returns a flow handle, and each has an overload that takes a client ID, which lets a client reconnect to a flow it started after a dropped connection. Corda Core's `vaultServiceFor` works over RPC too, so the same query DSL serves both sides:

```kotlin
val claim = rpc.vaultServiceFor<CordaClaim<String>>().single {
    claimProperty("legalEntityIdentifier")
    claimHolder(acme)
}

attestationService.issueStaticAttestation(
    state = claim,
    status = AttestationStatus.ACCEPTED
).returnValue.getOrThrow()
```

One detail to watch: the attestation service's issuing functions default to a *rejected* status. Nothing is accepted unless you say so, which is the right default for anything that's meant to carry trust.

## Summary

The ONIXLabs Corda Identity Framework turns identity into three building blocks. **Claims** are statements, issued by one party about itself or another, with a contract you can extend but not weaken. **Attestations** record that someone has checked a state and what they concluded, so a verifier can rely on the check without seeing what was checked. **Pointers** and **accounts** let claims be referenced without being copied, and scoped to the parties a node acts for.

The framework handles the mechanics: transactions, signatures, finality, versioning and queries. The decisions that remain are yours, and they're the ones that matter: which rules a claim must obey, whether an attestation should follow a state or stay pinned to what was checked, who must be told when something changes, and who should ever see a claim at all. Make those deliberately, and the same facts can be shared, trusted and reused across every CorDapp on your network.
