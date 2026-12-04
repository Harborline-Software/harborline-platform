using Bunit;
using Harborline.UIAdapters.Blazor.Components.Feedback;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

public sealed class EmptyStateNativeTests : BunitContext
{
    [Fact]
    public void VariantsContentActionAndHostContextRemainEquivalent()
    {
        var activations = 0;
        var cut = Render<HarborlineEmptyState>(parameters => parameters
            .Add(component => component.Title, "No payments yet.")
            .Add(component => component.Description, "Record the first payment.")
            .Add(component => component.Variant, EmptyStateVariant.Actionable)
            .Add(component => component.ActionLabel, "Record payment")
            .Add(component => component.OnAction, () => activations++)
            .Add(component => component.Class, "consumer")
            .AddUnmatched("lang", "en-US"));
        Assert.Equal("actionable", cut.Find("[data-hl-variant]").GetAttribute("data-hl-variant"));
        Assert.Equal("true", cut.Find("[data-hl-icon]").GetAttribute("aria-hidden"));
        Assert.Equal("button", cut.Find("button").GetAttribute("type"));
        cut.Find("button").Click();
        Assert.Equal(1, activations);
        Assert.Contains("consumer", cut.Find("[data-hl-variant]").ClassList);
    }

    [Fact]
    public void InvalidTitleAndIncompleteActionFailClosed()
    {
        Assert.Contains("title-required", Assert.ThrowsAny<Exception>(() => Render<HarborlineEmptyState>()).ToString());
        var error = Assert.ThrowsAny<Exception>(() => Render<HarborlineEmptyState>(parameters => parameters
            .Add(component => component.Title, "No items")
            .Add(component => component.ActionLabel, "Act")));
        Assert.Contains("action-incomplete", error.ToString());
    }

    [Theory]
    [Trait("ModuleConformance", "hlp.ui.empty-state")]
    [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.empty-state", MemberType = typeof(SharedFixtureBatch))]
    public void SharedFixtureConforms(string caseId, string? rawFixture)
    {
        SharedFixtureBatch.Run(caseId, rawFixture, () => {
            var raw = SharedFixtureBatch.Current;
            if (string.IsNullOrWhiteSpace(raw)) return;
            using var fixture = System.Text.Json.JsonDocument.Parse(raw);
            Assert.StartsWith("empty-state.", fixture.RootElement.GetProperty("id").GetString());
            if (fixture.RootElement.GetProperty("id").GetString() == "empty-state.markup")
            {
                var input = fixture.RootElement.GetProperty("input");
                var markup = Render<HarborlineEmptyState>(parameters => parameters
                    .Add(component => component.Variant, Enum.Parse<EmptyStateVariant>(input.GetProperty("variant").GetString()!, ignoreCase: true))
                    .Add(component => component.Title, input.GetProperty("title").GetString()!)
                    .Add(component => component.Description, input.GetProperty("description").GetString())
                    .Add(component => component.ActionLabel, input.GetProperty("label").GetString())
                    .Add(component => component.OnAction, () => { }));
                Assert.Equal(fixture.RootElement.GetProperty("expected").GetProperty("canonical").GetString(), Canonical(markup.Find(".hl-empty-state")));
                return;
            }
            var cut = Render<HarborlineEmptyState>(parameters => parameters.Add(component => component.Title, "No results"));
            Assert.Empty(cut.FindAll("[role=status]"));
            Assert.Equal("true", cut.Find("[data-hl-icon]").GetAttribute("aria-hidden"));
        });
    }


    // The same canonical form the React lane computes: attributes sorted by name, whitespace-only text
    // and comments dropped, bUnit's blazor:* markers dropped, so both lanes compare one fixture literal.
    private static string Canonical(AngleSharp.Dom.IElement root)
    {
        static string Escape(string value) => value.Replace("&", "&amp;", StringComparison.Ordinal).Replace("<", "&lt;", StringComparison.Ordinal).Replace(">", "&gt;", StringComparison.Ordinal).Replace("\"", "&quot;", StringComparison.Ordinal);
        var output = new System.Text.StringBuilder();
        void Walk(AngleSharp.Dom.INode node)
        {
            if (node is AngleSharp.Dom.IText text)
            {
                var value = System.Text.RegularExpressions.Regex.Replace(text.Data, @"\s+", " ").Trim();
                if (value.Length > 0) output.Append(Escape(value));
                return;
            }
            if (node is not AngleSharp.Dom.IElement element) return;
            output.Append('<').Append(element.LocalName);
            foreach (var attribute in element.Attributes.Where(a => !a.Name.StartsWith("blazor:", StringComparison.Ordinal)).OrderBy(a => a.Name, StringComparer.Ordinal))
            {
                output.Append(' ').Append(attribute.Name).Append("=\"").Append(Escape(attribute.Value)).Append('"');
            }
            output.Append('>');
            foreach (var child in element.ChildNodes) Walk(child);
            output.Append("</").Append(element.LocalName).Append('>');
        }
        Walk(root);
        return output.ToString();
    }
}
