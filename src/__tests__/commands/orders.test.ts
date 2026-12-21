import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Command } from "commander";
import { registerOrdersCommands } from "../../commands/orders.js";
import { EXIT } from "../../errors.js";

describe("orders commands", () => {
  let consoleSpy: ReturnType<typeof vi.spyOn>;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  let processExitSpy: ReturnType<typeof vi.spyOn>;

  // Mock SP client
  const mockCallAPI = vi.fn();
  const mockClient = { callAPI: mockCallAPI } as any;

  const resolveMarketplaceId = (_opts: { marketplace?: string }) => "ATVPDKIKX0DER";

  beforeEach(() => {
    consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    processExitSpy = vi.spyOn(process, "exit").mockImplementation((() => {}) as any);
    mockCallAPI.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("orders list outputs table by default", async () => {
    mockCallAPI.mockResolvedValueOnce({
      Orders: [
        {
          AmazonOrderId: "123-456-789",
          OrderStatus: "SHIPPED",
          PurchaseDate: "2024-01-01T00:00:00Z",
          NumberOfItemsShipped: 2,
          NumberOfItemsUnshipped: 0,
          OrderTotal: { Amount: "29.99", CurrencyCode: "USD" },
        },
      ],
    });

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync(["node", "test", "orders", "list"]);

    expect(mockCallAPI).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "getOrders", options: { version: "v0" } })
    );
    expect(consoleSpy).toHaveBeenCalled();
  });

  it("orders list --all follows NextToken across pages", async () => {
    mockCallAPI
      .mockResolvedValueOnce({ Orders: [{ AmazonOrderId: "1" }], NextToken: "tok1" })
      .mockResolvedValueOnce({ Orders: [{ AmazonOrderId: "2" }] });

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync(["node", "test", "orders", "list", "--all", "--json"]);

    expect(mockCallAPI).toHaveBeenCalledTimes(2);
    expect(mockCallAPI).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: expect.objectContaining({ NextToken: "tok1" }) })
    );
    expect(consoleSpy).toHaveBeenCalledWith(
      JSON.stringify([{ AmazonOrderId: "1" }, { AmazonOrderId: "2" }], null, 2)
    );
  });

  it("orders list fetches a single page without --all even when NextToken is present", async () => {
    mockCallAPI.mockResolvedValueOnce({ Orders: [{ AmazonOrderId: "1" }], NextToken: "tok1" });

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync(["node", "test", "orders", "list", "--json"]);

    expect(mockCallAPI).toHaveBeenCalledTimes(1);
  });

  it("orders list --limit sets MaxResultsPerPage and truncates results", async () => {
    mockCallAPI
      .mockResolvedValueOnce({
        Orders: [{ AmazonOrderId: "1" }, { AmazonOrderId: "2" }],
        NextToken: "tok1",
      })
      .mockResolvedValueOnce({ Orders: [{ AmazonOrderId: "3" }, { AmazonOrderId: "4" }] });

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync(["node", "test", "orders", "list", "--limit", "3", "--json"]);

    expect(mockCallAPI).toHaveBeenCalledWith(
      expect.objectContaining({ query: expect.objectContaining({ MaxResultsPerPage: 3 }) })
    );
    expect(consoleSpy).toHaveBeenCalledWith(
      JSON.stringify(
        [{ AmazonOrderId: "1" }, { AmazonOrderId: "2" }, { AmazonOrderId: "3" }],
        null,
        2
      )
    );
  });

  it("orders list caps MaxResultsPerPage at the API maximum of 100", async () => {
    mockCallAPI.mockResolvedValueOnce({ Orders: [] });

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync(["node", "test", "orders", "list", "--limit", "250"]);

    expect(mockCallAPI).toHaveBeenCalledWith(
      expect.objectContaining({ query: expect.objectContaining({ MaxResultsPerPage: 100 }) })
    );
  });

  it("orders list rejects a non-positive --limit", async () => {
    const program = new Command();
    program.exitOverride();
    program.configureOutput({ writeErr: () => {} });
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await expect(
      program.parseAsync(["node", "test", "orders", "list", "--limit", "0"])
    ).rejects.toThrow(/positive integer/);
    expect(mockCallAPI).not.toHaveBeenCalled();
  });

  it("orders list passes OrderTotal currency through to the table", async () => {
    mockCallAPI.mockResolvedValueOnce({
      Orders: [
        {
          AmazonOrderId: "1",
          OrderStatus: "SHIPPED",
          OrderTotal: { Amount: "12.50", CurrencyCode: "EUR" },
        },
      ],
    });

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync(["node", "test", "orders", "list"]);

    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining("€12.50"));
  });

  it("orders list exits with the auth code on a 401", async () => {
    mockCallAPI.mockRejectedValueOnce(new Error("401 Unauthorized"));

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync(["node", "test", "orders", "list"]);

    expect(processExitSpy).toHaveBeenCalledWith(EXIT.AUTH);
  });

  it("orders get rejects the unused --marketplace option", async () => {
    const program = new Command();
    program.exitOverride();
    program.configureOutput({ writeErr: () => {} });
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await expect(
      program.parseAsync(["node", "test", "orders", "get", "--order", "123", "--marketplace", "X"])
    ).rejects.toThrow(/unknown option/);
    expect(mockCallAPI).not.toHaveBeenCalled();
  });

  it("orders list outputs JSON with --json flag", async () => {
    const orderList = [{ AmazonOrderId: "123-456-789", OrderStatus: "SHIPPED" }];
    mockCallAPI.mockResolvedValueOnce({ Orders: orderList });

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync(["node", "test", "orders", "list", "--json"]);

    // The command outputs the extracted orderList array, not the full result
    expect(consoleSpy).toHaveBeenCalledWith(JSON.stringify(orderList, null, 2));
  });

  it("orders list splits a comma-separated --status into OrderStatuses", async () => {
    mockCallAPI.mockResolvedValueOnce({ Orders: [] });

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync(["node", "test", "orders", "list", "--status", "Pending, unshipped"]);

    expect(mockCallAPI).toHaveBeenCalledWith(
      expect.objectContaining({
        query: expect.objectContaining({ OrderStatuses: ["Pending", "Unshipped"] }),
      })
    );
  });

  it("orders list maps --status in any casing to the exact API enum", async () => {
    mockCallAPI.mockResolvedValueOnce({ Orders: [] });

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync([
      "node",
      "test",
      "orders",
      "list",
      "--status",
      "UNSHIPPED,partially_shipped,PartiallyShipped",
    ]);

    expect(mockCallAPI).toHaveBeenCalledWith(
      expect.objectContaining({
        query: expect.objectContaining({
          OrderStatuses: ["Unshipped", "PartiallyShipped", "PartiallyShipped"],
        }),
      })
    );
  });

  it("orders list rejects an unknown --status before calling the API", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program
      .parseAsync(["node", "test", "orders", "list", "--status", "Bogus"])
      .catch(() => {});

    expect(mockCallAPI).not.toHaveBeenCalled();
  });

  it("orders get prints a labeled summary with currency, items, and ship-to", async () => {
    mockCallAPI.mockResolvedValueOnce({
      AmazonOrderId: "123-456-789",
      OrderStatus: "SHIPPED",
      PurchaseDate: "2026-01-02T03:04:05Z",
      FulfillmentChannel: "AFN",
      SalesChannel: "Amazon.de",
      NumberOfItemsShipped: 2,
      NumberOfItemsUnshipped: 1,
      OrderTotal: { Amount: "45.00", CurrencyCode: "EUR" },
      ShippingAddress: {
        City: "Berlin",
        StateOrRegion: "BE",
        PostalCode: "10115",
        CountryCode: "DE",
      },
      BuyerInfo: { BuyerEmail: "x@marketplace.amazon.de" },
    });

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync(["node", "test", "orders", "get", "--order", "123-456-789"]);

    const output = consoleSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
    expect(output).toMatch(/Order ID:\s+123-456-789/);
    expect(output).toMatch(/Status:\s+SHIPPED/);
    expect(output).toMatch(/Total:\s+€45.00/);
    expect(output).toMatch(/Items:\s+3 \(2 shipped, 1 unshipped\)/);
    expect(output).toMatch(/Ship to:\s+Berlin, BE 10115, DE/);
    expect(output).toMatch(/Buyer:\s+x@marketplace.amazon.de/);
    expect(output).toContain("--json");
    // No raw JSON dumps of nested objects
    expect(output).not.toContain("{");
  });

  it("orders items truncates long titles in the table", async () => {
    const longTitle = "T".repeat(150);
    mockCallAPI.mockResolvedValueOnce({
      OrderItems: [{ ASIN: "B0", Title: longTitle, QuantityOrdered: 1 }],
    });

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync(["node", "test", "orders", "items", "--order", "1"]);

    const output = consoleSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
    expect(output).toContain("…");
    expect(output).not.toContain(longTitle);
  });

  it("orders get outputs JSON with --json flag", async () => {
    const order = { AmazonOrderId: "123-456-789", OrderStatus: "SHIPPED" };
    mockCallAPI.mockResolvedValueOnce(order);

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync(["node", "test", "orders", "get", "--order", "123-456-789", "--json"]);

    expect(mockCallAPI).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "getOrder", options: { version: "v0" } })
    );
    expect(consoleSpy).toHaveBeenCalledWith(JSON.stringify(order, null, 2));
  });

  it("orders list handles API errors gracefully", async () => {
    mockCallAPI.mockRejectedValueOnce(new Error("API Error"));

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync(["node", "test", "orders", "list"]);

    expect(consoleErrorSpy).toHaveBeenCalled();
    expect(processExitSpy).toHaveBeenCalledWith(1);
  });

  // ── orders items ──────────────────────────────────────────────────────────

  it("orders items outputs table by default", async () => {
    mockCallAPI.mockResolvedValueOnce({
      OrderItems: [
        {
          ASIN: "B001234567",
          SellerSKU: "SKU1",
          Title: "Widget Pro",
          QuantityOrdered: 2,
          QuantityShipped: 1,
          ItemPrice: { Amount: "19.99", CurrencyCode: "USD" },
        },
      ],
    });

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync(["node", "test", "orders", "items", "--order", "123-456-789"]);

    expect(mockCallAPI).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "getOrderItems",
        options: { version: "v0" },
        path: { orderId: "123-456-789" },
      })
    );
    // Table renders ASIN, SKU, and the formatted price
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining("B001234567"));
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining("SKU1"));
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining("19.99"));
  });

  it("orders items outputs JSON with --json flag", async () => {
    const orderItems = [
      {
        ASIN: "B001234567",
        SellerSKU: "SKU1",
        Title: "Widget Pro",
        QuantityOrdered: 2,
      },
    ];
    mockCallAPI.mockResolvedValueOnce({ OrderItems: orderItems });

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync([
      "node",
      "test",
      "orders",
      "items",
      "--order",
      "123-456-789",
      "--json",
    ]);

    expect(consoleSpy).toHaveBeenCalledWith(JSON.stringify(orderItems, null, 2));
  });

  it("orders items prints message when no items found", async () => {
    mockCallAPI.mockResolvedValueOnce({ OrderItems: [] });

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync(["node", "test", "orders", "items", "--order", "123-456-789"]);

    expect(consoleSpy).toHaveBeenCalledWith("No items found for this order.");
  });

  it("orders items handles API errors gracefully", async () => {
    mockCallAPI.mockRejectedValueOnce(new Error("API Error"));

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync(["node", "test", "orders", "items", "--order", "123-456-789"]);

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      expect.stringContaining("Failed to get order items")
    );
    expect(processExitSpy).toHaveBeenCalledWith(1);
  });

  it("orders items shows auth hint on 401 error", async () => {
    mockCallAPI.mockRejectedValueOnce(new Error("401 Unauthorized"));

    const program = new Command();
    program.exitOverride();
    registerOrdersCommands(program, mockClient, resolveMarketplaceId);

    await program.parseAsync(["node", "test", "orders", "items", "--order", "123-456-789"]);

    expect(consoleErrorSpy).toHaveBeenCalledTimes(2);
    expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining("auth login"));
  });
});
