using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using AngleSharp.Dom;
using Bunit;
using Harborline.Foundation.Localization;
using Harborline.UIAdapters.Blazor.Components.AI;
using Harborline.UIAdapters.Blazor.Localization;
using Xunit;
namespace Harborline.UIAdapters.Blazor.Tests;

public sealed class ConversationListTests : BunitContext
{
    private IRenderedComponent<ConversationListHost> Host(params HostGroup[] groups) =>
        Render<ConversationListHost>(p => p.Add(x => x.Groups, groups));

    private IRenderedComponent<ConversationListHost> Single(params HostRow[] rows) => Host(new HostGroup("Threads", rows));

    [Fact]
    public void RootPassesClassAndHostAttributes()
    {
        var cut = Render<HarborlineConversationList>(p => p.Add(x => x.Class, "extra").AddUnmatched("aria-label", "Threads"));
        var root = cut.Find("div");
        Assert.Equal(["hl-conversation-list", "extra"], root.ClassList);
        Assert.Equal("Threads", root.GetAttribute("aria-label"));
        Assert.Equal("ltr", root.GetAttribute("dir"));
    }

    [Fact]
    public void ItemStateDefaultsToOpen()
    {
        var cut = Render<HarborlineConversationListItem>(p => p.Add(x => x.OnSelect, () => { }));
        Assert.Equal(["hl-conversation-list__item"], cut.Find("li").ClassList);
    }

    [Theory, Trait("ModuleConformance", "hlp.ui.conversation-list")]
    [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.conversation-list", MemberType = typeof(SharedFixtureBatch))]
    public void SharedFixtureConforms(string caseId, string? rawFixture)
    {
        SharedFixtureBatch.Run(caseId, rawFixture, () =>
        {
            var raw = SharedFixtureBatch.Current;
            if (string.IsNullOrWhiteSpace(raw)) return;
            using var fixture = JsonDocument.Parse(raw);
            var id = fixture.RootElement.GetProperty("id").GetString()!;
            var input = fixture.RootElement.GetProperty("input");
            var expected = fixture.RootElement.GetProperty("expected");
            switch (id)
            {
                case "conversation-list.groups": Groups(input, expected); break;
                case "conversation-list.current": Current(expected); break;
                case "conversation-list.select": Select(input, expected); break;
                case "conversation-list.parts": Parts(input, expected); break;
                case "conversation-list.state": States(input, expected); break;
                case "conversation-list.status": Status(input, expected); break;
                case "conversation-list.unread": Unread(input, expected); break;
                case "conversation-list.actions": Actions(input, expected); break;
                case "conversation-list.keyboard-order": KeyboardOrder(input, expected); break;
                case "conversation-list.localization-rtl": Localization(input, expected); break;
                case "conversation-list.invalid-input": Invalid(input, expected); break;
                case "conversation-list.row-classes": RowClasses(input, expected); break;
                case "conversation-list.markup": Markup(input, expected); break;
                case "conversation-list.pinned": Pinned(input, expected); break;
                case "conversation-list.collapsible-group": CollapsibleGroup(input, expected); break;
                case "conversation-list.collapsible-controlled": CollapsibleControlled(input, expected); break;
                case "conversation-list.collapsible-markup": CollapsibleMarkup(input, expected); break;
                default: throw new InvalidOperationException($"unhandled fixture case {id}");
            }
        });
    }

    private void Groups(JsonElement input, JsonElement expected)
    {
        var groups = input.GetProperty("groups").EnumerateArray()
            .Select(g => new HostGroup(g.GetProperty("heading").GetString(), g.GetProperty("items").EnumerateArray().Select(i => new HostRow(i.GetString()!)).ToArray()))
            .ToArray();
        var cut = Host(groups);
        var names = Strings(expected, "listNames");
        var counts = expected.GetProperty("listItems").EnumerateArray().Select(x => x.GetInt32()).ToArray();
        var lists = cut.FindAll("ul");
        Assert.Equal(names.Length, lists.Count);
        for (var index = 0; index < lists.Count; index++)
        {
            Assert.Equal(expected.GetProperty("listTag").GetString(), lists[index].TagName);
            var heading = cut.Find($"#{lists[index].GetAttribute("aria-labelledby")}");
            Assert.Equal(expected.GetProperty("headingTag").GetString(), heading.TagName);
            Assert.Equal(names[index], heading.TextContent);
            Assert.Equal(counts[index], lists[index].QuerySelectorAll("li").Length);
        }
    }

    private void Current(JsonElement expected)
    {
        var cut = Single(new HostRow("c1"), new HostRow("c2", Current: true));
        var buttons = cut.FindAll(".hl-conversation-list__select");
        Assert.Equal(expected.GetProperty("c1AriaCurrent").ValueKind == JsonValueKind.Null ? null : expected.GetProperty("c1AriaCurrent").GetString(), buttons[0].GetAttribute("aria-current"));
        Assert.Equal(expected.GetProperty("c2AriaCurrent").GetString(), buttons[1].GetAttribute("aria-current"));
        var active = expected.GetProperty("activeClass").GetString()!;
        Assert.DoesNotContain(active, cut.FindAll("li")[0].ClassList);
        Assert.Contains(active, cut.FindAll("li")[1].ClassList);
    }

    private void Select(JsonElement input, JsonElement expected)
    {
        var cut = Single(new HostRow("c1"), new HostRow("c2"));
        var target = input.GetProperty("activate").GetString()!;
        cut.FindAll(".hl-conversation-list__select").Single(b => b.TextContent == target).Click();
        Assert.Equal(Strings(expected, "selectedIds"), cut.Instance.Selected);
        Assert.Equal(expected.GetProperty("count").GetInt32(), cut.Instance.Selected.Count);
    }

    private void Parts(JsonElement input, JsonElement expected)
    {
        var cut = Single(new HostRow("c1", input.GetProperty("title").GetString(), Icon: input.GetProperty("icon").GetString(), Time: input.GetProperty("time").GetString(), Preview: input.GetProperty("preview").GetString()));
        var parts = cut.Find(".hl-conversation-list__select").Children.ToArray();
        Assert.Equal(Strings(expected, "order"), parts.Select(p => p.ClassName).ToArray());
        Assert.Equal(Strings(expected, "text"), parts.Select(p => p.TextContent).ToArray());
        Assert.Equal(expected.GetProperty("iconAriaHidden").GetString(), parts[0].GetAttribute("aria-hidden"));
    }

    private void States(JsonElement input, JsonElement expected)
    {
        var rows = input.GetProperty("states").EnumerateArray().Select((s, index) => new HostRow($"c{index}", State: s.ValueKind == JsonValueKind.Null ? ConversationState.Open : Enum.Parse<ConversationState>(s.GetString()!, ignoreCase: true))).ToArray();
        var cut = Single(rows);
        var classes = expected.GetProperty("itemClasses").EnumerateArray().Select(a => a.EnumerateArray().Select(x => x.GetString()!).ToArray()).ToArray();
        Assert.Equal(classes, cut.FindAll("li").Select(li => li.ClassList.ToArray()).ToArray());
    }

    private void Status(JsonElement input, JsonElement expected)
    {
        var cut = Host(new HostGroup("Earlier", [new HostRow("c1", State: ConversationState.Settled, Status: input.GetProperty("status").GetString(), Preview: input.GetProperty("preview").GetString())]));
        var status = cut.Find($".{expected.GetProperty("statusClass").GetString()}");
        Assert.Contains(expected.GetProperty("parentClass").GetString()!, status.ParentElement!.ClassList);
        Assert.Equal(expected.GetProperty("previewText").GetString(), status.ParentElement!.TextContent);
    }

    private void Unread(JsonElement input, JsonElement expected)
    {
        var cut = Single(input.GetProperty("unread").EnumerateArray().Select((u, index) => u.ValueKind == JsonValueKind.Null ? new HostRow($"c{index}") : new HostRow($"c{index}", UnreadCount: u.GetProperty("count").GetInt32(), UnreadLabel: u.GetProperty("label").GetString())).ToArray());
        var items = cut.FindAll("li");
        Assert.Equal(expected.GetProperty("badges").EnumerateArray().Select(x => x.GetInt32()).ToArray(), items.Select(li => li.QuerySelectorAll(".hl-badge").Length).ToArray());
        var badge = items[1].QuerySelector(".hl-badge")!;
        Assert.Contains(expected.GetProperty("partClass").GetString()!, badge.ParentElement!.ClassList);
        Assert.Contains(expected.GetProperty("partParentClass").GetString()!, badge.ParentElement!.ParentElement!.ClassList);
        Assert.Equal(Strings(expected, "badgeClasses"), badge.ClassList.ToArray());
        var count = badge.QuerySelector("[aria-hidden]")!;
        Assert.Equal(expected.GetProperty("visibleCount").GetString(), count.TextContent);
        Assert.Equal(expected.GetProperty("countAriaHidden").GetString(), count.GetAttribute("aria-hidden"));
        Assert.Equal(expected.GetProperty("label").GetString(), badge.QuerySelector(".hl-sr-only")!.TextContent);
    }

    private void Actions(JsonElement input, JsonElement expected)
    {
        var label = input.GetProperty("actionLabel").GetString()!;
        var rows = input.GetProperty("actions").EnumerateArray().Select((a, index) => new HostRow(index == 0 ? "AHU-03" : $"c{index}", ActionLabel: a.GetBoolean() ? label : null)).ToArray();
        var cut = Single(rows);
        var groups = cut.FindAll($".{expected.GetProperty("actionsClass").GetString()}");
        Assert.Equal(expected.GetProperty("actionsCount").GetInt32(), groups.Count);
        Assert.Equal(expected.GetProperty("actionsParent").GetString(), groups[0].ParentElement!.TagName);
        Assert.Equal(label, groups[0].QuerySelector("button")!.GetAttribute("aria-label"));
        Assert.Equal(expected.GetProperty("nestedInteractive").GetBoolean(), cut.FindAll(".hl-conversation-list__select button").Count > 0);
    }

    private void KeyboardOrder(JsonElement input, JsonElement expected)
    {
        var cut = Single(input.GetProperty("items").EnumerateArray().Select(i => new HostRow(i.GetString()!, ActionLabel: $"More for {i.GetString()}")).ToArray());
        // Native buttons with no tabindex: the tab order is document order.
        var order = cut.FindAll("button").Select(b =>
        {
            var title = b.Closest("li")!.QuerySelector(".hl-conversation-list__title")!.TextContent;
            return $"{(b.ClassList.Contains("hl-conversation-list__select") ? "select" : "action")}:{title}";
        }).ToArray();
        Assert.Empty(cut.FindAll("[tabindex]"));
        Assert.Equal(Strings(expected, "tabOrder"), order);
    }

    private void Localization(JsonElement input, JsonElement expected)
    {
        var locale = input.GetProperty("locale").GetString()!;
        var unread = input.GetProperty("unread");
        var cut = Render<HarborlineLocaleProvider>(p => p
            .Add(x => x.Locale, locale)
            .Add(x => x.Direction, HarborlineLocaleScope.DirectionForLocale(locale))
            .AddChildContent<ConversationListHost>(h => h.Add(x => x.Groups, [new HostGroup(input.GetProperty("heading").GetString(), [new HostRow("c1", input.GetProperty("title").GetString(), UnreadCount: unread.GetProperty("count").GetInt32(), UnreadLabel: unread.GetProperty("label").GetString())])])));
        Assert.Equal(expected.GetProperty("dir").GetString(), cut.Find(".hl-conversation-list").GetAttribute("dir"));
        var list = cut.Find("ul");
        Assert.Equal(expected.GetProperty("heading").GetString(), cut.Find($"#{list.GetAttribute("aria-labelledby")}").TextContent);
        Assert.Equal(expected.GetProperty("title").GetString(), cut.Find(".hl-conversation-list__title").TextContent);
        Assert.Equal(expected.GetProperty("label").GetString(), cut.Find(".hl-badge .hl-sr-only").TextContent);
    }

    private void Invalid(JsonElement input, JsonElement expected)
    {
        var errors = new List<string>();
        foreach (var n in input.GetProperty("unreadCounts").EnumerateArray())
        {
            // The host renders the Unread part for any non-zero count, so zero goes to the part directly.
            var count = n.GetInt32();
            errors.Add(Assert.Throws<InvalidOperationException>(() =>
            {
                if (count == 0) Render<HarborlineConversationListUnread>(p => p.Add(x => x.Count, 0));
                else Single(new HostRow("c1", UnreadCount: count, UnreadLabel: "unread"));
            }).Message);
        }
        errors.Add(Assert.Throws<InvalidOperationException>(() => Host(new HostGroup(null, [new HostRow("c1")]))).Message);
        Assert.Equal(Strings(expected, "errors"), errors);
    }

    private void RowClasses(JsonElement input, JsonElement expected)
    {
        var cut = Single(new HostRow("c1", Current: input.GetProperty("current").GetBoolean(), State: Enum.Parse<ConversationState>(input.GetProperty("state").GetString()!, ignoreCase: true), ActionLabel: "More"));
        var li = cut.Find("li");
        Assert.Equal(Strings(expected, "itemClasses"), li.ClassList.ToArray());
        Assert.Equal(Strings(expected, "selectClasses"), li.Children[0].ClassList.ToArray());
        Assert.Equal(Strings(expected, "actionsClasses"), li.Children[1].ClassList.ToArray());
    }

    private void Markup(JsonElement input, JsonElement expected)
    {
        string S(string name) => input.GetProperty(name).GetString()!;
        var cut = Host(new HostGroup(S("heading"), [new HostRow("c1", S("title"),
            Current: input.GetProperty("current").GetBoolean(),
            State: Enum.Parse<ConversationState>(S("state"), ignoreCase: true),
            UnreadCount: input.GetProperty("unread").GetProperty("count").GetInt32(), UnreadLabel: input.GetProperty("unread").GetProperty("label").GetString(),
            ActionLabel: S("actionLabel"), Icon: S("icon"), Time: S("time"), Status: S("status"), Preview: S("preview"))]));
        Assert.Equal(expected.GetProperty("canonical").GetString(), Canonical(cut.Find(".hl-conversation-list")));
    }

    private void Pinned(JsonElement input, JsonElement expected)
    {
        var cut = Host(new HostGroup("Pinned", [new HostRow("c1", input.GetProperty("title").GetString(), PinnedLabel: input.GetProperty("label").GetString())]));
        var part = cut.Find($".{expected.GetProperty("partClass").GetString()}");
        Assert.Contains(expected.GetProperty("parentClass").GetString()!, part.ParentElement!.ClassList);
        var icon = part.QuerySelector($".{expected.GetProperty("iconClass").GetString()}")!;
        Assert.Equal(expected.GetProperty("iconAriaHidden").GetString(), icon.GetAttribute("aria-hidden"));
        Assert.Equal(expected.GetProperty("label").GetString(), part.QuerySelector(".hl-sr-only")!.TextContent);
        Assert.Equal(expected.GetProperty("selectText").GetString(), part.ParentElement!.TextContent);
    }

    private void CollapsibleGroup(JsonElement input, JsonElement expected)
    {
        var cut = Host(new HostGroup(input.GetProperty("heading").GetString(), input.GetProperty("items").EnumerateArray().Select(i => new HostRow(i.GetString()!)).ToArray(), Collapsible: true, DefaultOpen: input.GetProperty("defaultOpen").GetBoolean()));
        Assert.Contains(expected.GetProperty("composes").GetString()!, cut.Find(".hl-conversation-list__group--collapsible").ClassList);
        var toggle = cut.Find("h3 > button");
        Assert.Equal(expected.GetProperty("headingTag").GetString(), toggle.ParentElement!.TagName);
        Assert.Equal(expected.GetProperty("toggleTag").GetString(), toggle.TagName);
        IElement Region() => cut.Find($"#{cut.Find("h3 > button").GetAttribute("aria-controls")}");
        Assert.Equal(expected.GetProperty("controlsRole").GetString(), Region().GetAttribute("role"));
        Assert.Equal(expected.GetProperty("controlsHoldsList").GetBoolean(), Region().QuerySelector("ul.hl-conversation-list__list") is not null);
        Assert.Equal(expected.GetProperty("regionNamedByHeading").GetBoolean(), cut.Find($"#{Region().GetAttribute("aria-labelledby")}").TextContent == input.GetProperty("heading").GetString());
        var before = expected.GetProperty("before");
        Assert.Equal(before.GetProperty("expanded").GetString(), toggle.GetAttribute("aria-expanded"));
        Assert.Equal(before.GetProperty("hidden").GetBoolean(), Region().HasAttribute("hidden"));
        toggle.Click();
        var after = expected.GetProperty("after");
        Assert.Equal(after.GetProperty("expanded").GetString(), cut.Find("h3 > button").GetAttribute("aria-expanded"));
        Assert.Equal(after.GetProperty("hidden").GetBoolean(), Region().HasAttribute("hidden"));
        Assert.Equal(expected.GetProperty("listItems").GetInt32(), Region().QuerySelectorAll("li").Length);
        Assert.Equal(expected.GetProperty("openChanges").EnumerateArray().Select(x => x.GetBoolean()).ToArray(), cut.Instance.OpenChanges);
    }

    private void CollapsibleControlled(JsonElement input, JsonElement expected)
    {
        var cut = Host(new HostGroup(input.GetProperty("heading").GetString(), [new HostRow("c1")], Collapsible: true, Open: input.GetProperty("open").GetBoolean()));
        cut.Find("h3 > button").Click();
        Assert.Equal(expected.GetProperty("openChanges").EnumerateArray().Select(x => x.GetBoolean()).ToArray(), cut.Instance.OpenChanges);
        Assert.Equal(expected.GetProperty("expandedAfterClick").GetString(), cut.Find("h3 > button").GetAttribute("aria-expanded"));
        Assert.Equal(expected.GetProperty("hiddenAfterClick").GetBoolean(), cut.Find("[role=region]").HasAttribute("hidden"));
    }

    private void CollapsibleMarkup(JsonElement input, JsonElement expected)
    {
        string S(string name) => input.GetProperty(name).GetString()!;
        var cut = Host(new HostGroup(S("heading"), [new HostRow("c1", S("title"), State: Enum.Parse<ConversationState>(S("state"), ignoreCase: true), PinnedLabel: S("pinnedLabel"))], Collapsible: true, DefaultOpen: input.GetProperty("defaultOpen").GetBoolean()));
        Assert.Equal(expected.GetProperty("canonical").GetString(), Canonical(cut.Find(".hl-conversation-list")));
    }

    private static string[] Strings(JsonElement expected, string property) => expected.GetProperty(property).EnumerateArray().Select(v => v.GetString()!).ToArray();

    // The same canonical form the React lane computes: attributes sorted by name, generated id values
    // renamed id-1, id-2 in order of first use, whitespace-only text dropped, comments dropped.
    private static string Canonical(IElement root)
    {
        var ids = new Dictionary<string, string>(StringComparer.Ordinal);
        string Id(string value) => ids.TryGetValue(value, out var known) ? known : ids[value] = $"id-{ids.Count + 1}";
        static string Escape(string value) => value.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;").Replace("\"", "&quot;");
        var output = new StringBuilder();
        void Walk(INode node)
        {
            if (node is IText text)
            {
                var value = Regex.Replace(text.Data, @"\s+", " ").Trim();
                if (value.Length > 0) output.Append(Escape(value));
                return;
            }
            if (node is not IElement element) return;
            var tag = element.LocalName;
            output.Append('<').Append(tag);
            // bUnit marks event handlers with blazor:* attributes a browser never receives.
            foreach (var attribute in element.Attributes.Where(a => !a.Name.StartsWith("blazor:", StringComparison.Ordinal)).OrderBy(a => a.Name, StringComparer.Ordinal))
            {
                var value = attribute.Name is "id" or "aria-labelledby" or "aria-controls" ? Id(attribute.Value) : attribute.Value;
                output.Append(' ').Append(attribute.Name).Append("=\"").Append(Escape(value)).Append('"');
            }
            output.Append('>');
            foreach (var child in element.ChildNodes) Walk(child);
            output.Append("</").Append(tag).Append('>');
        }
        Walk(root);
        return output.ToString();
    }
}
