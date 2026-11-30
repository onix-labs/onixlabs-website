---
title: "Persistence Ignorance Is Bliss"
description: "Why Entity Framework's DbContext and DbSet<T> aren't your domain's repositories, and how to keep a domain model ignorant of how it's stored."
category: standards
order: 3
path: /Documentation/CSharp/Persistence-Ignorance-Is-Bliss
advert: aero
published: 2026-11-30
---

This article takes a deep dive into one of the longest-running debates among C# developers: whether a repository has any place on top of Entity Framework, what `DbContext` and `DbSet<T>` really are, why a domain model should know nothing about how it's stored, and how to decide where the mapping between the two belongs.

## A Pattern Already Implemented

The argument usually goes something like this: Entity Framework already implements the repository pattern, so writing your own on top of it is redundant. `DbContext` is the repository. Wrapping it in another layer is ceremony, indirection, and a waste of everybody's time.

Most people making that argument point at `DbContext`, and most of them gloss over `DbSet<T>` entirely. That's a shame, because once you look at what each of them actually does, the argument starts to come apart.

**`DbContext` is a unit of work.** It tracks the objects you've loaded, keeps a single instance for each row, records what you've changed, and writes all of it to the database in one transaction when you call `SaveChanges`. That's the definition of a unit of work, almost word for word. It also has `Add`, `Update` and `Remove` methods of its own, which forward to the matching set. They're convenient when the type is only known while the program runs, but they blur what the class is for, and they're a big part of why people mistake it for a repository.

**`DbSet<T>` is a repository.** It's a collection-like gateway to every stored instance of `T`: you can add to it, remove from it, and query it.

So the claim is half right. Entity Framework does give you a repository, and a unit of work to go with it. **But they're not *your* repository, or *your* unit of work.** They provide the mechanics, not the meaning. A `DbSet<Order>` knows how to store an order. It has no idea what an order *is*, which orders are outstanding, or what it means for an order to be placed.

## Mechanics, Not Meaning

This is where the debate usually goes wrong, because there are two very different things that people call a generic repository, and only one of them deserves the criticism. Code samples here and throughout leave out documentation comments and `using` directives for brevity.

### The Generic Wrapper

The first is a thin wrapper around `DbSet<T>`:

```csharp
public interface IRepository<T>
{
    T? Find(Guid id);
    IQueryable<T> Query();
    void Add(T entity);
    void Remove(T entity);
}
```

Let me be clear: if this is what you're wrapping around `DbSet<T>`, the other side is right. **It adds nothing.** It's `DbSet<T>` with the serial numbers filed off: the same mechanics, a different name, and an `IQueryable<T>` that hands Entity Framework straight back to whoever calls it. Nobody decided what it should do. It does whatever `DbSet<T>` does, because that's where it came from.

### The Generic Contract

The second looks similar, and it's the opposite in every way that matters. It isn't a wrapper around anything. It's a decision, made by the domain, about what *every* repository in the domain must be able to do:

```csharp
public interface IRepository<in TKey, TAggregate> where TKey : notnull where TAggregate : class
{
    Task<TAggregate?> FindByIdAsync(TKey id, CancellationToken cancellationToken = default);
    IAsyncEnumerable<TAggregate> GetAllAsync(CancellationToken cancellationToken = default);

    Task AddAsync(TAggregate aggregate, CancellationToken cancellationToken = default);
    Task AddRangeAsync(IEnumerable<TAggregate> aggregates, CancellationToken cancellationToken = default);

    Task UpdateAsync(TAggregate aggregate, CancellationToken cancellationToken = default);
    Task UpdateRangeAsync(IEnumerable<TAggregate> aggregates, CancellationToken cancellationToken = default);

    Task RemoveAsync(TAggregate aggregate, CancellationToken cancellationToken = default);
    Task RemoveRangeAsync(IEnumerable<TAggregate> aggregates, CancellationToken cancellationToken = default);
}
```

Here, the domain has decided that every repository can add, update and remove its aggregates, list them all, and find one by its ID. **Finding by ID is the only query that every repository allows.** There's no `IQueryable<T>`, so no caller can write a query of its own, and nothing about it mentions Entity Framework. A few details are deliberate:

- **It's asynchronous throughout,** with a cancellation token on every method. A contract has to suit every implementation, not just the easiest one, and some implementations need to reach the database just to apply an update. We'll write one of those later.
- **`FindByIdAsync` returns a nullable aggregate,** because "there's no such order" is an ordinary answer, not an exceptional one.
- **`GetAllAsync` streams its results** as an `IAsyncEnumerable<T>`, rather than loading every aggregate into memory before returning the first.
- **`TKey` is marked `in`,** because a key only ever goes into a repository. Variance only applies to reference types, so with keys like ours, which are structs, it's a statement of intent more than a feature. `TAggregate` can't be marked either way, because aggregates go in through `AddAsync` and come out through `FindByIdAsync`.

### The Domain Repository

Each aggregate then gets a repository of its own, which inherits the contract and adds the questions only that aggregate is asked. These are usually its query paths:

```csharp
public interface IOrderRepository : IRepository<OrderId, Order>
{
    Task<IReadOnlyList<Order>> FindPlacedForAsync(CustomerId customerId, CancellationToken cancellationToken = default);
}
```

It doesn't mention tables, queries or Entity Framework, and it lives with the domain, not with the data access code. It's a statement, written in the language of the business, of what the domain needs from storage. **The domain owns the question; Entity Framework is just one way of answering it.**

The difference matters because the domain model should be **persistence ignorant**. It should express the data and the rules of the business, and nothing else. It shouldn't know whether it's stored in SQL Server, PostgreSQL, a document database, or a text file on someone's desktop. That means it shouldn't know about Entity Framework either.

## Write the Code You Wish You Had

Someone once said something to me that completely changed how I think about writing domain models:

> Write the code you wish you had. — Andrew Lord

Most data-driven code starts at the bottom. Design the tables, generate or annotate the entities, then build the business logic on whatever shape falls out. The domain ends up looking like the database, because the database came first.

Start at the top instead. Forget about storage, and write the code that carries out a piece of business: placing an order.

```csharp
public sealed class PlaceOrderHandler(IOrderRepository orders, IUnitOfWork unitOfWork)
{
    public async Task HandleAsync(OrderId id, CancellationToken cancellationToken = default)
    {
        Order order = await orders.FindByIdAsync(id, cancellationToken) ?? throw new InvalidOperationException($"Order {id} doesn't exist.");

        order.Place();

        await orders.UpdateAsync(order, cancellationToken);
        await unitOfWork.CommitAsync(cancellationToken);
    }
}
```

Apart from the repository contract, none of these types exist yet. That's the point. This is the code I *wish* I had: find the order, place it, record the change, commit. It reads like the business describes it, and it's already told me what the rest of the code needs to look like.

Notice the call to `UpdateAsync`. With Entity Framework underneath, you could leave it out: the context is already watching the order it loaded, and would notice the change on its own. But code that relies on that is code that knows Entity Framework is there. **Telling the repository what changed works with any kind of storage; expecting it to notice only works with one.**

Notice, too, that the repository doesn't save anything. Repositories record changes, and the unit of work commits them, all together or not at all:

```csharp
public interface IUnitOfWork
{
    Task CommitAsync(CancellationToken cancellationToken = default);
}
```

The order is where the rules live:

```csharp
public readonly record struct OrderId(Guid Value);

public readonly record struct CustomerId(Guid Value);

public readonly record struct Money(decimal Amount, string Currency)
{
    public static Money operator *(Money price, int quantity) => new(price.Amount * quantity, price.Currency);
}

public sealed class OrderLine
{
    public OrderLine(string sku, int quantity, Money unitPrice)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(sku);
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(quantity);

        this.Sku = sku;
        this.Quantity = quantity;
        this.UnitPrice = unitPrice;
    }

    public string Sku { get; }
    public int Quantity { get; }
    public Money UnitPrice { get; }
    public Money Total => this.UnitPrice * this.Quantity;
}

public sealed class Order
{
    private readonly List<OrderLine> lines = [];

    public Order(OrderId id, CustomerId customerId)
    {
        this.Id = id;
        this.CustomerId = customerId;
    }

    public OrderId Id { get; }
    public CustomerId CustomerId { get; }
    public bool IsPlaced { get; private set; }
    public IReadOnlyList<OrderLine> Lines => this.lines;

    public void AddLine(OrderLine line)
    {
        if (this.IsPlaced)
            throw new InvalidOperationException("A placed order can't be changed.");

        this.lines.Add(line);
    }

    public void Place()
    {
        if (this.IsPlaced)
            throw new InvalidOperationException("This order has already been placed.");

        if (this.lines.Count == 0)
            throw new InvalidOperationException("An order needs at least one line before it can be placed.");

        this.IsPlaced = true;
    }
}
```

Look at what isn't here. There are no attributes, no `virtual` navigation properties, no public setters, and no `using Microsoft.EntityFrameworkCore`. The project this lives in doesn't even reference Entity Framework. An order can't be changed once it's placed, and it can't be placed while it's empty, and nothing outside the class can make it otherwise.

You can test every one of those rules without a database, a mock, or a container. You just create an order and call its methods.

Now the domain is written, where does the persistence go? Somewhere else entirely, in the data access layer. How it gets there depends on one thing: how well the shape of the domain fits the shape of the database.

## When the Shapes Fit: Configure the Domain Model

Our order fits a database comfortably. An order is a row, its lines are rows in another table, and every property is a value a column can hold. The gap between the two shapes, the **impedance mismatch**, is small.

When the mismatch is small, Entity Framework can map the domain model directly, using fluent configuration that lives in the data access layer:

```csharp
internal sealed class OrderConfiguration : IEntityTypeConfiguration<Order>
{
    public void Configure(EntityTypeBuilder<Order> builder)
    {
        builder.ToTable("Orders");
        builder.HasKey(order => order.Id);

        builder.Property(order => order.Id)
            .HasConversion(id => id.Value, value => new OrderId(value))
            .ValueGeneratedNever();

        builder.Property(order => order.CustomerId)
            .HasConversion(id => id.Value, value => new CustomerId(value));

        builder.HasMany(order => order.Lines).WithOne().IsRequired();
        builder.Navigation(order => order.Lines).HasField("lines");
    }
}

internal sealed class OrderLineConfiguration : IEntityTypeConfiguration<OrderLine>
{
    public void Configure(EntityTypeBuilder<OrderLine> builder)
    {
        builder.ToTable("OrderLines");
        builder.Property<int>("Id");
        builder.HasKey("Id");

        builder.Property(line => line.Sku).HasMaxLength(32);
        builder.Property(line => line.Quantity);

        builder.ComplexProperty(line => line.UnitPrice, price =>
        {
            price.Property(money => money.Amount).HasPrecision(18, 4);
            price.Property(money => money.Currency).HasMaxLength(3);
        });
    }
}
```

The table names, the column lengths, the decimal precision and the key that a line needs in the database, but not in the domain, all live here. The domain model knows none of it.

The context is Entity Framework's unit of work, so we let it say so in the domain's language:

```csharp
internal sealed class OrderingContext(DbContextOptions<OrderingContext> options) : DbContext(options), IUnitOfWork
{
    public Task CommitAsync(CancellationToken cancellationToken = default) => this.SaveChangesAsync(cancellationToken);

    protected override void OnModelCreating(ModelBuilder modelBuilder) =>
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(OrderingContext).Assembly);
}
```

### Implementing the Contract Once

The generic contract has a generic implementation to match. It's written once, for Entity Framework, and every repository that maps its domain model directly inherits it:

```csharp
internal abstract class Repository<TKey, TAggregate>(DbContext context) : IRepository<TKey, TAggregate>
    where TKey : notnull
    where TAggregate : class
{
    protected DbSet<TAggregate> Set => context.Set<TAggregate>();

    protected virtual IQueryable<TAggregate> Aggregates => this.Set;

    public async Task<TAggregate?> FindByIdAsync(TKey id, CancellationToken cancellationToken = default) =>
        await this.Aggregates.SingleOrDefaultAsync(this.HasId(id), cancellationToken).ConfigureAwait(false);

    public async IAsyncEnumerable<TAggregate> GetAllAsync([EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        await foreach (TAggregate aggregate in this.Aggregates.AsAsyncEnumerable().WithCancellation(cancellationToken).ConfigureAwait(false))
            yield return aggregate;
    }

    public Task AddAsync(TAggregate aggregate, CancellationToken cancellationToken = default)
    {
        this.Set.Add(aggregate);
        return Task.CompletedTask;
    }

    public Task UpdateAsync(TAggregate aggregate, CancellationToken cancellationToken = default)
    {
        this.Set.Update(aggregate);
        return Task.CompletedTask;
    }

    public Task RemoveAsync(TAggregate aggregate, CancellationToken cancellationToken = default)
    {
        this.Set.Remove(aggregate);
        return Task.CompletedTask;
    }

    protected abstract Expression<Func<TAggregate, bool>> HasId(TKey id);
}
```

The range methods follow the same pattern, using `AddRange`, `UpdateRange` and `RemoveRange`, and are left out here. Two members are left to each repository: `HasId`, which says how to find an aggregate by its key, and `Aggregates`, which a repository can override to say what an aggregate is made of.

The order repository inherits all of that, and adds only what's specific to orders:

```csharp
internal sealed class OrderRepository(OrderingContext context) : Repository<OrderId, Order>(context), IOrderRepository
{
    protected override IQueryable<Order> Aggregates => base.Aggregates.Include(order => order.Lines);

    public async Task<IReadOnlyList<Order>> FindPlacedForAsync(CustomerId customerId, CancellationToken cancellationToken = default) => await this.Aggregates
        .Where(order => order.CustomerId == customerId && order.IsPlaced)
        .ToListAsync(cancellationToken)
        .ConfigureAwait(false);

    protected override Expression<Func<Order, bool>> HasId(OrderId id) => order => order.Id == id;
}
```

Notice the `Include`. The repository knows that an order and its lines are loaded together, every time, whichever method is called, so no caller can forget them and no caller has to know.

That's three layers, each with one job. The generic contract says what every repository can do. The domain repository says what's special about orders. The generic implementation does the mechanical work once, for every aggregate.

Every application that takes this approach ends up writing this plumbing, along with the parts we haven't covered: transactions, merging, error handling, logging. [ONIXLabs Aero](/Products/Aero) provides it out of the box. It takes the contract a step further, splitting it into read-only, add-only, update-only, merge-only and remove-only roles, so that code can ask for exactly the capability it needs. The split pays off in variance, too: once the write side is separate, it can mark its aggregate `in`, so a repository that can add any kind of order can be handed to code that only ever adds one kind.

### The Fingerprints Left Behind

I'd love to tell you the domain model got through this untouched, but that wouldn't be quite true. Mapping a domain model directly always leaves a few small fingerprints on it, and it's worth being honest about them.

Our order line needs one more constructor:

```csharp
private OrderLine()
{
    this.Sku = string.Empty;
}
```

Without it, Entity Framework refuses to build the model at all:

> Cannot bind 'unitPrice' in 'OrderLine(string sku, int quantity, Money unitPrice)'. Note that only mapped properties can be bound to constructor parameters. Navigations to related entities, including references to owned types, cannot be bound.

Entity Framework can pass simple values to a constructor, but not a complex property like `UnitPrice`, so it needs a constructor it can call with nothing. And the configuration names the private field behind `Lines`, as a string, so renaming that field now breaks the mapping without breaking the build.

These are concessions, but they're small ones. The domain still doesn't reference Entity Framework, its rules still hold, and the private constructor can't be called by anyone else. **That's the deal you make with fluent configuration: a few small concessions, in exchange for no mapping code at all.** It's a good deal, as long as the concessions stay small.

The configuration has two traps of its own, and neither of them announces itself:

- **Read-only properties aren't mapped unless you ask.** Leave out `builder.Property(line => line.Quantity)`, and Entity Framework quietly treats `Quantity` as if it weren't there: no column, no error, and every line comes back with a quantity of zero. Configure every property the domain exposes without a setter.
- **A relationship without a foreign key property is optional.** Leave out `IsRequired()`, and the column linking a line to its order allows nulls. Remove an order, and its lines stay behind, attached to nothing.

## When the Shapes Don't Fit: A Separate Persistence Model

Now the business changes. An order no longer has two states; it moves through four stages, and what you can do with an order depends entirely on which stage it's at:

- A **draft** order can have lines added to it, and can be placed.
- A **placed** order can be shipped or cancelled, but can't be changed.
- A **shipped** order has a tracking number.
- A **cancelled** order has a reason.

We could add a status enum and four more nullable properties to `Order`, and guard every method with checks on the status. That's the code the database would like us to write. It's not the code I wish I had. The code I wish I had makes the wrong thing impossible to write, so each stage becomes a type of its own, and each type has only the behaviour that makes sense at that stage:

```csharp
public abstract class Order
{
    private protected Order(OrderId id, CustomerId customerId, IEnumerable<OrderLine> lines)
    {
        this.Id = id;
        this.CustomerId = customerId;
        this.Lines = [..lines];
    }

    public OrderId Id { get; }
    public CustomerId CustomerId { get; }
    public IReadOnlyList<OrderLine> Lines { get; }
}

public sealed class DraftOrder(OrderId id, CustomerId customerId, IEnumerable<OrderLine> lines) : Order(id, customerId, lines)
{
    public DraftOrder WithLine(OrderLine line) => new(this.Id, this.CustomerId, [..this.Lines, line]);

    public PlacedOrder Place(DateTimeOffset placedAt) => new(this.Id, this.CustomerId, this.Lines, placedAt);
}

public sealed class PlacedOrder : Order
{
    public PlacedOrder(OrderId id, CustomerId customerId, IEnumerable<OrderLine> lines, DateTimeOffset placedAt) : base(id, customerId, lines)
    {
        if (this.Lines.Count == 0)
            throw new ArgumentException("A placed order needs at least one line.", nameof(lines));

        this.PlacedAt = placedAt;
    }

    public DateTimeOffset PlacedAt { get; }

    public ShippedOrder Ship(string trackingNumber, DateTimeOffset shippedAt) =>
        new(this.Id, this.CustomerId, this.Lines, this.PlacedAt, trackingNumber, shippedAt);

    public CancelledOrder Cancel(string reason, DateTimeOffset cancelledAt) =>
        new(this.Id, this.CustomerId, this.Lines, this.PlacedAt, reason, cancelledAt);
}
```

`ShippedOrder` and `CancelledOrder` follow the same pattern: a constructor that validates the tracking number or the reason, and properties to read them. Neither has any methods, because nothing more can happen to an order at either stage.

There's no `IsPlaced` flag to check, and no way to call `Ship` on a draft, because a draft doesn't have a `Ship` method. Every rule that the first model enforced with an exception, this one enforces with the compiler. And because the rules live in the constructors, even code that rebuilds an order from storage can't build one the business wouldn't allow.

`OrderLine` changes too. Free of the database, it can become what it always was: a value. It doesn't need an identity, a key or a private constructor any more, so it can be a record, with [value semantics](/Documentation/DotNet/Equality-And-Value-Semantics) to match:

```csharp
public sealed record OrderLine
{
    public OrderLine(string sku, int quantity, Money unitPrice)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(sku);
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(quantity);

        this.Sku = sku;
        this.Quantity = quantity;
        this.UnitPrice = unitPrice;
    }

    public string Sku { get; }
    public int Quantity { get; }
    public Money UnitPrice { get; }
    public Money Total => this.UnitPrice * this.Quantity;
}
```

### Measuring the Mismatch

This model is better, and it no longer fits the database. Count the ways:

- **An order changes type over its life.** Entity Framework can map a class hierarchy to a table, but it can't change the type of an object it's already tracking. A draft that becomes a placed order is, to Entity Framework, one object being replaced by another with the same key.
- **Every change creates a new object.** `Place` doesn't change the draft; it returns a new `PlacedOrder`. Entity Framework's change tracking is built on watching the objects it loaded change. Ours never do.
- **The table is wider than any one stage.** Shipped orders have tracking numbers, cancelled orders have reasons, and drafts have neither. One table holds them all, so those columns have to allow nulls, even though no stage of the domain does.
- **The lines are values, not entities.** The database still needs a key for each row. The domain no longer has one to give it.

We could bend the domain model until Entity Framework could map it again: put the setters back, put the status flag back, give the lines their key back. That's exactly the trap. **The mismatch doesn't go away because you refuse to map it; it just moves into the domain.**

### Configure a Persistence Model Instead

So we give the database a model of its own. It lives in the data access layer, it's shaped like the tables, and it's exactly as simple as it looks:

```csharp
internal enum OrderStage
{
    Draft,
    Placed,
    Shipped,
    Cancelled,
}

internal sealed class OrderRecord
{
    public Guid Id { get; set; }
    public Guid CustomerId { get; set; }
    public OrderStage Stage { get; set; }
    public DateTimeOffset? PlacedAt { get; set; }
    public DateTimeOffset? ShippedAt { get; set; }
    public string? TrackingNumber { get; set; }
    public DateTimeOffset? CancelledAt { get; set; }
    public string? CancellationReason { get; set; }
    public List<OrderLineRecord> Lines { get; set; } = [];
}

internal sealed class OrderLineRecord
{
    public int Id { get; set; }
    public Guid OrderId { get; set; }
    public string Sku { get; set; } = string.Empty;
    public int Quantity { get; set; }
    public decimal UnitPrice { get; set; }
    public string Currency { get; set; } = string.Empty;
}
```

Public setters, nullable columns, a status enum and no rules at all. In a domain model, that would be an anaemic model, and I'd object to it. Here, it's the right design. **This model isn't anaemic by accident; it's anaemic by job description.** Its only job is to look like the table, and it's `internal`, so nothing outside the data access layer can see it, let alone depend on it.

Fluent configuration still does the mapping, but now it maps the persistence model, where every type and column lines up and no concessions are needed:

```csharp
internal sealed class OrderRecordConfiguration : IEntityTypeConfiguration<OrderRecord>
{
    public void Configure(EntityTypeBuilder<OrderRecord> builder)
    {
        builder.ToTable("Orders");
        builder.HasKey(order => order.Id);
        builder.Property(order => order.Id).ValueGeneratedNever();
        builder.Property(order => order.Stage).HasConversion<string>().HasMaxLength(16);
        builder.Property(order => order.TrackingNumber).HasMaxLength(64);
        builder.Property(order => order.CancellationReason).HasMaxLength(512);
        builder.HasMany(order => order.Lines).WithOne().HasForeignKey(line => line.OrderId);
    }
}
```

The line records have a configuration of their own, for the lengths and precision of their columns. This time the relationship is required without being told, because `OrderLineRecord.OrderId` is a `Guid`, which can't be null.

### The Same Contract, Mapped

The contract hasn't changed. An order repository must still find, list, add, update and remove orders, so the domain repository still inherits `IRepository<OrderId, Order>`. Only its query has changed, because the business now asks a different question, "which orders are waiting to ship?":

```csharp
public interface IOrderRepository : IRepository<OrderId, Order>
{
    Task<IReadOnlyList<PlacedOrder>> FindAwaitingShipmentAsync(CancellationToken cancellationToken = default);
}
```

What has changed is the implementation underneath. The generic implementation we wrote earlier hands domain objects straight to a `DbSet<T>`, and that's exactly what we can no longer do. So the contract gets a second generic implementation, for repositories that store their aggregates as records:

```csharp
internal abstract class MappedRepository<TKey, TAggregate, TRecord>(DbContext context) : IRepository<TKey, TAggregate>
    where TKey : notnull
    where TAggregate : class
    where TRecord : class, new()
{
    protected DbSet<TRecord> Records => context.Set<TRecord>();

    protected virtual IQueryable<TRecord> Query => this.Records;

    public async Task<TAggregate?> FindByIdAsync(TKey id, CancellationToken cancellationToken = default)
    {
        TRecord? record = await this.FindRecordAsync(id, cancellationToken).ConfigureAwait(false);
        return record is null ? null : this.ToAggregate(record);
    }

    public async IAsyncEnumerable<TAggregate> GetAllAsync([EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        await foreach (TRecord record in this.Query.AsAsyncEnumerable().WithCancellation(cancellationToken).ConfigureAwait(false))
            yield return this.ToAggregate(record);
    }

    public Task AddAsync(TAggregate aggregate, CancellationToken cancellationToken = default)
    {
        TRecord record = new();
        this.Apply(aggregate, record);
        this.Records.Add(record);
        return Task.CompletedTask;
    }

    public async Task UpdateAsync(TAggregate aggregate, CancellationToken cancellationToken = default)
    {
        TRecord record = await this.FindExistingRecordAsync(aggregate, cancellationToken).ConfigureAwait(false);
        this.Apply(aggregate, record);
    }

    public async Task RemoveAsync(TAggregate aggregate, CancellationToken cancellationToken = default)
    {
        TRecord record = await this.FindExistingRecordAsync(aggregate, cancellationToken).ConfigureAwait(false);
        this.Records.Remove(record);
    }

    protected abstract TKey IdOf(TAggregate aggregate);

    protected abstract Expression<Func<TRecord, bool>> HasId(TKey id);

    protected abstract TAggregate ToAggregate(TRecord record);

    protected abstract void Apply(TAggregate aggregate, TRecord record);

    private async Task<TRecord> FindExistingRecordAsync(TAggregate aggregate, CancellationToken cancellationToken)
    {
        TKey id = this.IdOf(aggregate);
        TRecord? record = await this.FindRecordAsync(id, cancellationToken).ConfigureAwait(false);
        return record ?? throw new InvalidOperationException($"Nothing is stored with the ID {id}.");
    }

    private async Task<TRecord?> FindRecordAsync(TKey id, CancellationToken cancellationToken) =>
        await this.Query.SingleOrDefaultAsync(this.HasId(id), cancellationToken).ConfigureAwait(false);
}
```

The range methods call the single ones in a loop, and are left out again. This is the implementation that made the contract asynchronous: `UpdateAsync` and `RemoveAsync` have to find the record before they can change it, and that means a trip to the database.

It also explains why `UpdateAsync` works when handed a different object from the one that was loaded. The repository finds the record by the aggregate's ID and copies the aggregate onto it, so it doesn't matter whether the order is the one it handed out or a brand new `PlacedOrder` with the same ID.

### Mapping Between the Two Models

The order repository supplies the four things the generic implementation can't know: how to find an order's ID, how to find its record, and how to translate in each direction.

```csharp
internal sealed class OrderRepository(OrderingContext context) : MappedRepository<OrderId, Order, OrderRecord>(context), IOrderRepository
{
    protected override IQueryable<OrderRecord> Query => base.Query.Include(order => order.Lines);

    public async Task<IReadOnlyList<PlacedOrder>> FindAwaitingShipmentAsync(CancellationToken cancellationToken = default)
    {
        List<OrderRecord> records = await this.Query
            .Where(order => order.Stage == OrderStage.Placed)
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);

        return [..records.Select(this.ToAggregate).Cast<PlacedOrder>()];
    }

    protected override OrderId IdOf(Order order) => order.Id;

    protected override Expression<Func<OrderRecord, bool>> HasId(OrderId id) => order => order.Id == id.Value;

    protected override Order ToAggregate(OrderRecord record)
    {
        OrderId id = new(record.Id);
        CustomerId customerId = new(record.CustomerId);
        IReadOnlyList<OrderLine> lines = [..record.Lines.Select(line => new OrderLine(line.Sku, line.Quantity, new Money(line.UnitPrice, line.Currency)))];

        return record.Stage switch
        {
            OrderStage.Draft => new DraftOrder(id, customerId, lines),
            OrderStage.Placed => new PlacedOrder(id, customerId, lines, Required(record.PlacedAt)),
            OrderStage.Shipped => new ShippedOrder(id, customerId, lines, Required(record.PlacedAt), Required(record.TrackingNumber), Required(record.ShippedAt)),
            OrderStage.Cancelled => new CancelledOrder(id, customerId, lines, Required(record.PlacedAt), Required(record.CancellationReason), Required(record.CancelledAt)),
            _ => throw new InvalidOperationException($"Order {record.Id} is at an unknown stage: {record.Stage}."),
        };
    }

    protected override void Apply(Order order, OrderRecord record)
    {
        record.Id = order.Id.Value;
        record.CustomerId = order.CustomerId.Value;
        record.Lines.Clear();
        record.Lines.AddRange(order.Lines.Select(line => new OrderLineRecord
        {
            Sku = line.Sku,
            Quantity = line.Quantity,
            UnitPrice = line.UnitPrice.Amount,
            Currency = line.UnitPrice.Currency,
        }));

        switch (order)
        {
            case DraftOrder:
                record.Stage = OrderStage.Draft;
                break;
            case PlacedOrder placed:
                record.Stage = OrderStage.Placed;
                record.PlacedAt = placed.PlacedAt;
                break;
            case ShippedOrder shipped:
                record.Stage = OrderStage.Shipped;
                record.PlacedAt = shipped.PlacedAt;
                record.ShippedAt = shipped.ShippedAt;
                record.TrackingNumber = shipped.TrackingNumber;
                break;
            case CancelledOrder cancelled:
                record.Stage = OrderStage.Cancelled;
                record.PlacedAt = cancelled.PlacedAt;
                record.CancelledAt = cancelled.CancelledAt;
                record.CancellationReason = cancelled.Reason;
                break;
            default:
                throw new ArgumentException($"Orders of type {order.GetType().Name} can't be stored.", nameof(order));
        }
    }

    private static T Required<T>(T? value, [CallerArgumentExpression(nameof(value))] string column = "") where T : struct =>
        value ?? throw new InvalidOperationException($"{column} is empty, but the order's stage requires it.");

    private static string Required(string? value, [CallerArgumentExpression(nameof(value))] string column = "") =>
        value ?? throw new InvalidOperationException($"{column} is empty, but the order's stage requires it.");
}
```

Look at the calls to `Required` in `ToAggregate`. Every one of them marks a place where the table can't promise what the domain promises: a placed order always has a placement time, but the column that stores it allows nulls. That's the impedance mismatch, made visible, and contained in one method instead of spread across the domain. If a row ever breaks the promise, the error names the column, rather than surfacing later as a `NullReferenceException` somewhere else.

Replacing every line on each save is the simplest thing that works. Entity Framework deletes the rows that were removed from the collection and inserts the new ones, which is fine for an order with a handful of lines; a larger aggregate would compare them instead.

### What Changed, and What Didn't

The handler for placing an order changes, because placing an order now gives you a new one:

```csharp
public sealed class PlaceOrderHandler(IOrderRepository orders, IUnitOfWork unitOfWork, TimeProvider time)
{
    public async Task HandleAsync(OrderId id, CancellationToken cancellationToken = default)
    {
        DraftOrder draft = await orders.FindByIdAsync(id, cancellationToken) as DraftOrder ?? throw new InvalidOperationException($"Order {id} isn't a draft.");

        await orders.UpdateAsync(draft.Place(time.GetUtcNow()), cancellationToken);
        await unitOfWork.CommitAsync(cancellationToken);
    }
}
```

It still finds, updates and commits, through the same contract, and the same unit of work. The domain changed, and so did the order repository's one query, because the business changed. **Nothing about either of them changed because of the database.** We moved from mapping the domain model directly to mapping a separate model behind it, rewrote the configuration and the repository, and the domain didn't notice. It has no reason to; it never knew how it was stored in the first place.

That's what the domain's own interfaces buy you. They aren't an extra layer over Entity Framework. They're a boundary that lets you choose, for each part of the domain, how much of the database's shape you're willing to accept, and change your mind later without the rest of the application knowing.

## Choosing Between Them

Both approaches keep Entity Framework out of the domain model. The difference is how much of its shape the domain model has to accept, and that comes down to the impedance mismatch:

| The domain model | The mismatch | Map it with |
| --- | --- | --- |
| Has a class per table and a property per column | Low | Fluent configuration over the domain model |
| Needs a private constructor or a named field, and nothing more | Low | Fluent configuration over the domain model |
| Changes type, or creates a new object for each change | High | A separate persistence model |
| Spreads one object over several tables, or packs several into one | High | A separate persistence model |
| Has rules that would need nullable columns, flags or public setters to store | High | A separate persistence model |

A simple test: **count the concessions.** Start with fluent configuration over the domain model, and keep a list of everything you change in the domain so that Entity Framework can map it. A private constructor is a concession. So is a field name. While the list stays that short, map the domain model directly. When the list includes public setters, flags, nullable properties the business doesn't have, or a type that has to stay the same when the business says it shouldn't, the mismatch is high, and it's time for a persistence model of its own.

Make that decision for each aggregate, not for the whole application. Most of an application's domain usually maps directly. The parts that don't are often the most important parts, because they're the parts with the most rules.

## Justifications & Rebuttals

> `DbContext` already is the repository.

It's a unit of work, a change tracker and an identity map. `DbSet<T>` is the closest thing Entity Framework has to a repository, and it's a repository for any `T` at all. It knows how to store an order. It doesn't know what one is, and it can't answer the questions the domain actually asks without the caller writing the query. **A repository that can answer any question about storage can't answer a single question about the business.**

> It's just an extra layer of indirection.

If it's a generic wrapper around `DbSet<T>`, I agree with you. Delete it. A generic contract is different: it's the domain deciding what every repository must be able to do, and a domain repository is the domain stating what it needs from one aggregate. Neither is a layer over Entity Framework. Entity Framework is the layer underneath, and that's exactly where it belongs.

> You lose the power of LINQ and `IQueryable<T>`.

You don't lose it; you put it where it belongs. The repository uses LINQ to its full extent. What callers lose is the ability to write any query they like against the database, from anywhere in the application, and that's the point. A query written once, in one place, behind a name that says what it's for, is easier to read, to optimise, and to change than the same query scattered across a dozen services.

Returning `IQueryable<T>` from a repository doesn't keep that power; it leaks the database through the domain's front door. Every caller can now compose a query that Entity Framework may or may not be able to translate, and you'll find out which while the program runs.

That said, not every read is a domain operation. A report, a search screen or a dashboard doesn't need an order's rules, just its data. Those can query the database directly, through Entity Framework or plain SQL, without going through the domain at all.

> Testing doesn't need it. Use the in-memory provider, or SQLite.

Microsoft disagrees. Its own guidance on [choosing a testing strategy](https://learn.microsoft.com/en-us/ef/core/testing/choosing-a-testing-strategy) says that using the in-memory provider as a database fake is "highly discouraged", and warns that "testing against SQLite does not guarantee the same results as against SQL Server, or any other database." For a reliable test double, it recommends exactly what this article describes:

> For a proper, reliable test double, consider introducing a repository layer which mediates between your application code and EF Core.

More importantly, a persistence-ignorant domain model doesn't need a database to test its rules. It doesn't need a repository either. You create an order, call its methods and check the result. The repositories get integration tests of their own, against the database you actually use. **Each test tests one thing, and neither needs to pretend.**

> You'll never change your database.

Probably not. Persistence ignorance was never about swapping SQL Server for PostgreSQL on a Friday afternoon. It's about letting the domain change for business reasons, without asking the database's permission. Look back at the four stages of an order: the database didn't change at all, and the domain changed completely.

> Mapping code is waste.

When the mismatch is low, there isn't any; fluent configuration maps the domain model directly. When the mismatch is high, it's there whether you write mapping code or not. Skip the mapping, and the mismatch moves into the domain model as nullable properties, status flags and public setters, where every rule in the domain has to work around it. **You pay for the mismatch either way. Mapping code just means you pay once, in one place.**

> Annotated entities are simpler.

They're simpler to write. They aren't simpler to keep. An entity annotated with `[Table]`, `[Column]` and `[MaxLength]` has the database's schema written all over it, its project references Entity Framework, and in most codebases it comes with public setters so that the mapping can fill it in. Before long, the rules that should live in the entity live in services instead, and the entity is a bag of properties: an anaemic domain model, designed by the database.

Fluent configuration does everything the attributes do, from outside the domain model. And I can't think of anybody who has ever wished for a `[Column("cust_id")]` on their order.

## Conclusion

Entity Framework already implements the repository and unit of work patterns, and that's exactly why I like building on it. It provides the mechanics, and it provides them well. **But mechanics aren't meaning.** The domain's generic contract states what every repository must do, its domain repositories state what each aggregate needs, in the business's language, and Entity Framework is one way of meeting both.

Write the domain model first: the data and the rules, the code you wish you had. Then decide how it's stored. When its shape fits the database, configure Entity Framework to map it directly, and accept a few small concessions. When it doesn't, give the database a model of its own, and map between the two in the repository. Either way, the decision lives in the data access layer, and the domain never needs to know which one you made.

The best domain model is one that doesn't know it's being stored. Ignorance, in this one case, really is bliss.
